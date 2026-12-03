// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title PerpetuaMarket
 * @notice Perpetual binary prediction-market encyclopedia on Hedera EVM.
 *         Complete-set + constant-product (x * y = k) AMM backed 1:1 by native HBAR,
 *         optimistic escalation with 2x counter-challenges, perpetual epoch rollovers,
 *         HCS-anchored AI jury rulings, and on-chain AI agent spending guardrails.
 */
contract PerpetuaMarket {
    uint256 public constant BPS_DENOMINATOR = 10_000;
    uint256 public constant PRICE_SCALE = 1_000_000;
    uint16 public constant MAX_FEE_BPS = 1_000; // 10%
    uint256 public constant CHALLENGER_REWARD_BPS = 5_000; // 50% of fee_pool
    uint256 public constant MIN_RESERVE = 1_000;
    uint256 public constant MIN_SEED_LIQUIDITY = 1_000_000; // 0.01 HBAR in tinybars (1 HBAR = 1e8 tinybars on Hedera EVM)
    uint16 public constant DEFAULT_FEE_BPS = 100; // 1%
    uint256 public constant DEFAULT_ESCALATION_BOND = 50_000_000; // 0.5 HBAR in tinybars
    uint64 public constant DEFAULT_CHALLENGE_WINDOW_SEC = 300; // 5 minutes
    uint64 public constant MIN_EPOCH_LENGTH_SEC = 10;
    uint64 public constant MAX_EPOCH_LENGTH_SEC = 315_360_000; // 10 years
    uint256 public constant MAX_CLAIM_TEXT_LEN = 1024;
    uint256 public constant MAX_EVIDENCE_URIS = 10;

    enum Outcome {
        Yes,
        No
    }

    enum Verdict {
        None,
        True,
        False,
        Unresolved
    }

    enum MarketStatus {
        Open,
        Escalated,
        Ruled,
        Settled
    }

    struct Claim {
        uint256 id;
        address creator;
        string text;
        bytes32 textHash;
        string[] evidenceUris;
        string category;
        uint64 epochLength;
        uint64 currentEpoch;
        MarketStatus status;
        string pageHash;
        uint64 pageHashUpdatedAt;
        uint64 createdAt;
    }

    struct Market {
        uint256 claimId;
        uint64 epoch;
        uint256 yesReserve;
        uint256 noReserve;
        uint256 collateralVault;
        uint256 outstandingYes;
        uint256 outstandingNo;
        uint256 feePool;
        uint16 feeBps;
        uint64 openedAt;
        uint64 epochEnd;
        MarketStatus status;
        address challenger;
        Outcome challengerSide;
        uint256 challengerBond;
        address counterChallenger;
        Outcome counterSide;
        uint256 counterBond;
        uint64 escalatedAt;
        uint32 snapYesPriceE6;
        Verdict verdict;
        string attestationHash; // HCS topic:seq + SHA-256 bundle hash
        uint64 ruledAt;
        uint64 challengeDeadline;
        uint64 settledAt;
        uint256 retainedLiquidity;
    }

    struct Position {
        uint256 yesShares;
        uint256 noShares;
    }

    struct AgentPolicy {
        bool registered;
        bool paused;
        string name;
        uint256 maxTradeWei;
        uint256 dailyLimitWei;
        uint256 spentToday;
        uint64 windowStart;
    }

    struct ConfigView {
        address owner;
        address resolver;
        uint16 feeBps;
        uint256 escalationBond;
        uint64 challengeWindowSec;
        uint256 juryCostFund;
        uint256 nextClaimId;
        string hcsTopicId;
    }

    struct BuyQuote {
        uint256 sharesOut;
        uint256 fee;
        uint256 netCollateral;
        uint256 newYesReserve;
        uint256 newNoReserve;
        uint32 postYesPriceE6;
        uint32 postNoPriceE6;
    }

    struct SellQuote {
        uint256 grossCollateral;
        uint256 netCollateral;
        uint256 fee;
        uint256 newYesReserve;
        uint256 newNoReserve;
        uint32 postYesPriceE6;
        uint32 postNoPriceE6;
    }

    address public owner;
    address public resolver;
    uint16 public feeBps;
    uint256 public escalationBond;
    uint64 public challengeWindowSec;
    uint256 public juryCostFund;
    uint256 public nextClaimId;
    string public hcsTopicId;

    bool private _locked;

    mapping(uint256 => Claim) private _claims;
    mapping(uint256 => mapping(uint64 => Market)) private _markets;
    mapping(uint256 => mapping(uint64 => mapping(address => Position))) private _positions;
    mapping(address => uint256) public claimableRefunds;
    mapping(address => AgentPolicy) public agentPolicies;

    event ClaimCreated(
        uint256 indexed claimId,
        address indexed creator,
        bytes32 textHash,
        string category,
        uint64 epoch,
        uint256 seedLiquidity,
        uint64 epochEnd
    );
    event TradeExecuted(
        uint256 indexed claimId,
        uint64 indexed epoch,
        address indexed trader,
        bool isBuy,
        Outcome outcome,
        uint256 collateralAmount,
        uint256 sharesAmount,
        uint256 fee,
        uint32 postYesPriceE6
    );
    event ClaimEscalated(
        uint256 indexed claimId,
        uint64 indexed epoch,
        address indexed challenger,
        Outcome challengerSide,
        uint256 bond,
        uint32 snapYesPriceE6
    );
    event RulingSubmitted(
        uint256 indexed claimId,
        uint64 indexed epoch,
        address indexed resolver,
        Verdict verdict,
        string attestationHash,
        uint64 challengeDeadline
    );
    event RulingChallenged(
        uint256 indexed claimId,
        uint64 indexed epoch,
        address indexed counterChallenger,
        Outcome counterSide,
        uint256 counterBond
    );
    event EpochSettled(
        uint256 indexed claimId,
        uint64 indexed epoch,
        Verdict verdict,
        uint256 traderLiability,
        uint256 retainedLiquidity,
        uint64 nextEpochOpened
    );
    event EpochAdvanced(
        uint256 indexed claimId,
        uint64 closedEpoch,
        uint64 newEpoch,
        uint256 retainedLiquidity
    );
    event SharesRedeemed(
        uint256 indexed claimId,
        uint64 indexed epoch,
        address indexed account,
        uint256 payout
    );
    event PageHashUpdated(uint256 indexed claimId, string pageHash, uint64 updatedAt);
    event TransferFailedRefundCredited(address indexed recipient, uint256 amount);
    event AgentPolicyUpdated(
        address indexed agent,
        string name,
        uint256 maxTradeWei,
        uint256 dailyLimitWei,
        bool paused
    );
    event AgentActionExecuted(
        address indexed agent,
        uint256 indexed claimId,
        uint64 epoch,
        string actionType,
        uint256 amountWei,
        string hcsAuditRef
    );

    modifier onlyOwner() {
        require(msg.sender == owner, "Only owner");
        _;
    }

    modifier onlyResolver() {
        require(msg.sender == resolver, "Only resolver");
        _;
    }

    modifier onlyResolverOrOwner() {
        require(msg.sender == resolver || msg.sender == owner, "Only resolver or owner");
        _;
    }

    modifier nonReentrant() {
        require(!_locked, "Reentrancy");
        _locked = true;
        _;
        _locked = false;
    }

    constructor(
        address _owner,
        address _resolver,
        uint16 _feeBps,
        uint256 _escalationBond,
        uint64 _challengeWindowSec,
        string memory _hcsTopicId
    ) {
        require(_owner != address(0), "Invalid owner");
        require(_resolver != address(0), "Invalid resolver");
        uint16 fee = _feeBps == 0 ? DEFAULT_FEE_BPS : _feeBps;
        require(fee <= MAX_FEE_BPS, "feeBps exceeds MAX_FEE_BPS");
        uint256 bond = _escalationBond == 0 ? DEFAULT_ESCALATION_BOND : _escalationBond;
        require(bond > 0, "escalationBond must be positive");
        uint64 window = _challengeWindowSec == 0
            ? DEFAULT_CHALLENGE_WINDOW_SEC
            : _challengeWindowSec;

        owner = _owner;
        resolver = _resolver;
        feeBps = fee;
        escalationBond = bond;
        challengeWindowSec = window;
        hcsTopicId = _hcsTopicId;
        nextClaimId = 1;
    }

    // ---- Pure AMM Math ----

    function divCeil(uint256 a, uint256 b) public pure returns (uint256) {
        require(b > 0, "Division by zero");
        if (a == 0) return 0;
        return ((a - 1) / b) + 1;
    }

    function isqrtFloor(uint256 x) public pure returns (uint256) {
        if (x == 0) return 0;
        uint256 z = (x + 1) / 2;
        uint256 y = x;
        while (z < y) {
            y = z;
            z = (x / z + z) / 2;
        }
        return y;
    }

    function isqrtCeil(uint256 x) public pure returns (uint256) {
        uint256 fl = isqrtFloor(x);
        if (fl * fl == x) return fl;
        return fl + 1;
    }

    function priceE6(uint256 yesReserve, uint256 noReserve) public pure returns (uint32 yesP, uint32 noP) {
        uint256 total = yesReserve + noReserve;
        require(total > 0, "Zero reserves");
        uint256 yp = (noReserve * PRICE_SCALE) / total;
        yesP = uint32(yp);
        noP = uint32(PRICE_SCALE - yp);
    }

    function quoteBuy(
        uint256 yesReserve,
        uint256 noReserve,
        uint256 collateralIn,
        Outcome outcome,
        uint16 _feeBps
    ) public pure returns (BuyQuote memory q) {
        require(collateralIn > 0 && _feeBps <= MAX_FEE_BPS, "Invalid buy params");
        require(yesReserve >= MIN_RESERVE && noReserve >= MIN_RESERVE, "Reserve below floor");

        uint256 fee = divCeil(collateralIn * _feeBps, BPS_DENOMINATOR);
        uint256 netCollateral = collateralIn - fee;
        require(netCollateral > 0, "Zero net collateral");

        uint256 k = yesReserve * noReserve;
        uint256 newYes;
        uint256 newNo;
        uint256 swapOut;

        if (outcome == Outcome.Yes) {
            newNo = noReserve + netCollateral;
            newYes = divCeil(k, newNo);
            require(newYes >= MIN_RESERVE, "YES reserve floor");
            swapOut = yesReserve - newYes;
        } else {
            newYes = yesReserve + netCollateral;
            newNo = divCeil(k, newYes);
            require(newNo >= MIN_RESERVE, "NO reserve floor");
            swapOut = noReserve - newNo;
        }

        require(newYes * newNo >= k, "Invariant k violation");

        uint256 sharesOut = netCollateral + swapOut;
        (uint32 pYes, uint32 pNo) = priceE6(newYes, newNo);

        q = BuyQuote({
            sharesOut: sharesOut,
            fee: fee,
            netCollateral: netCollateral,
            newYesReserve: newYes,
            newNoReserve: newNo,
            postYesPriceE6: pYes,
            postNoPriceE6: pNo
        });
    }

    function quoteSell(
        uint256 yesReserve,
        uint256 noReserve,
        uint256 sharesIn,
        Outcome outcome,
        uint16 _feeBps
    ) public pure returns (SellQuote memory q) {
        require(sharesIn > 0 && _feeBps <= MAX_FEE_BPS, "Invalid sell params");
        require(yesReserve >= MIN_RESERVE && noReserve >= MIN_RESERVE, "Reserve below floor");

        (uint256 rIn, uint256 rOut) = outcome == Outcome.Yes
            ? (yesReserve, noReserve)
            : (noReserve, yesReserve);

        uint256 b = rIn + rOut + sharesIn;
        uint256 disc = b * b - 4 * sharesIn * rOut;
        uint256 sqrtDisc = isqrtCeil(disc);
        require(b > sqrtDisc, "Zero sell output");
        uint256 grossCollateral = (b - sqrtDisc) / 2;
        require(grossCollateral > 0, "Zero gross collateral");

        uint256 newROut = rOut - grossCollateral;
        uint256 newRIn = rIn + sharesIn - grossCollateral;
        require(newROut >= MIN_RESERVE && newRIn >= MIN_RESERVE, "Reserve floor");
        require(newRIn * newROut >= rIn * rOut, "Invariant k violation");

        uint256 fee = divCeil(grossCollateral * _feeBps, BPS_DENOMINATOR);
        uint256 netCollateral = grossCollateral - fee;
        require(netCollateral > 0, "Zero net collateral");

        (uint256 newYes, uint256 newNo) = outcome == Outcome.Yes
            ? (newRIn, newROut)
            : (newROut, newRIn);
        (uint32 pYes, uint32 pNo) = priceE6(newYes, newNo);

        q = SellQuote({
            grossCollateral: grossCollateral,
            netCollateral: netCollateral,
            fee: fee,
            newYesReserve: newYes,
            newNoReserve: newNo,
            postYesPriceE6: pYes,
            postNoPriceE6: pNo
        });
    }

    // ---- Core Claim & Market Entrypoints ----

    function createClaim(
        string calldata text,
        string[] calldata evidenceUris,
        string calldata category,
        uint64 epochLength
    ) external payable returns (uint256 claimId) {
        require(bytes(text).length > 0 && bytes(text).length <= MAX_CLAIM_TEXT_LEN, "Invalid claim text");
        require(bytes(category).length > 0 && bytes(category).length <= 64, "Invalid category");
        require(evidenceUris.length <= MAX_EVIDENCE_URIS, "Too many evidence URIs");
        require(
            epochLength >= MIN_EPOCH_LENGTH_SEC && epochLength <= MAX_EPOCH_LENGTH_SEC,
            "epochLength out of range"
        );
        require(msg.value >= MIN_SEED_LIQUIDITY, "Below MIN_SEED_LIQUIDITY");

        claimId = nextClaimId;
        nextClaimId += 1;

        uint64 nowSec = uint64(block.timestamp);
        bytes32 textHash = keccak256(bytes(text));

        Claim storage c = _claims[claimId];
        c.id = claimId;
        c.creator = msg.sender;
        c.text = text;
        c.textHash = textHash;
        for (uint256 i = 0; i < evidenceUris.length; i++) {
            require(bytes(evidenceUris[i]).length > 0 && bytes(evidenceUris[i]).length <= 512, "Invalid URI");
            c.evidenceUris.push(evidenceUris[i]);
        }
        c.category = category;
        c.epochLength = epochLength;
        c.currentEpoch = 1;
        c.status = MarketStatus.Open;
        c.createdAt = nowSec;

        _initFreshMarket(claimId, 1, msg.value, nowSec, epochLength);

        emit ClaimCreated(
            claimId,
            msg.sender,
            textHash,
            category,
            1,
            msg.value,
            nowSec + epochLength
        );
    }

    function buy(
        uint256 claimId,
        Outcome outcome,
        uint256 minShares
    ) public payable nonReentrant returns (uint256 sharesOut) {
        _enforceAgentGuardrails(msg.sender, msg.value);
        sharesOut = _buyInternal(claimId, outcome, minShares);
    }

    /**
     * @notice Autonomous AI agent buy entrypoint that enforces on-chain spending guardrails
     *         and emits an HCS audit reference linking the on-chain trade to its reasoning log.
     */
    function agentBuy(
        uint256 claimId,
        Outcome outcome,
        uint256 minShares,
        string calldata hcsAuditRef
    ) external payable nonReentrant returns (uint256 sharesOut) {
        _enforceAgentGuardrails(msg.sender, msg.value);
        uint64 epoch = _claims[claimId].currentEpoch;
        sharesOut = _buyInternal(claimId, outcome, minShares);
        emit AgentActionExecuted(msg.sender, claimId, epoch, "BUY", msg.value, hcsAuditRef);
    }

    function _buyInternal(
        uint256 claimId,
        Outcome outcome,
        uint256 minShares
    ) internal returns (uint256 sharesOut) {
        Claim storage claim = _claims[claimId];
        require(claim.id != 0, "Claim not found");
        uint64 epoch = claim.currentEpoch;
        Market storage m = _markets[claimId][epoch];
        require(m.status == MarketStatus.Open, "Market not open");
        require(msg.value > 0, "Zero deposit");

        BuyQuote memory q = quoteBuy(m.yesReserve, m.noReserve, msg.value, outcome, m.feeBps);
        require(q.sharesOut >= minShares, "Slippage limit exceeded");

        m.yesReserve = q.newYesReserve;
        m.noReserve = q.newNoReserve;
        m.collateralVault += q.netCollateral;
        m.feePool += q.fee;

        Position storage pos = _positions[claimId][epoch][msg.sender];
        if (outcome == Outcome.Yes) {
            m.outstandingYes += q.sharesOut;
            pos.yesShares += q.sharesOut;
        } else {
            m.outstandingNo += q.sharesOut;
            pos.noShares += q.sharesOut;
        }

        emit TradeExecuted(
            claimId,
            epoch,
            msg.sender,
            true,
            outcome,
            msg.value,
            q.sharesOut,
            q.fee,
            q.postYesPriceE6
        );
        return q.sharesOut;
    }

    function sell(
        uint256 claimId,
        Outcome outcome,
        uint256 shares,
        uint256 minCollateralOut
    ) external nonReentrant returns (uint256 netOut) {
        Claim storage claim = _claims[claimId];
        require(claim.id != 0, "Claim not found");
        uint64 epoch = claim.currentEpoch;
        Market storage m = _markets[claimId][epoch];
        require(m.status == MarketStatus.Open, "Market not open");
        require(shares > 0, "Zero shares");

        Position storage pos = _positions[claimId][epoch][msg.sender];
        if (outcome == Outcome.Yes) {
            require(pos.yesShares >= shares, "Insufficient YES shares");
        } else {
            require(pos.noShares >= shares, "Insufficient NO shares");
        }

        SellQuote memory q = quoteSell(m.yesReserve, m.noReserve, shares, outcome, m.feeBps);
        require(q.netCollateral >= minCollateralOut, "Slippage limit exceeded");
        require(m.collateralVault >= q.grossCollateral, "Vault underflow");

        m.yesReserve = q.newYesReserve;
        m.noReserve = q.newNoReserve;
        m.collateralVault -= q.grossCollateral;
        m.feePool += q.fee;

        if (outcome == Outcome.Yes) {
            m.outstandingYes -= shares;
            pos.yesShares -= shares;
        } else {
            m.outstandingNo -= shares;
            pos.noShares -= shares;
        }

        _safeSendHbar(msg.sender, q.netCollateral);

        emit TradeExecuted(
            claimId,
            epoch,
            msg.sender,
            false,
            outcome,
            q.netCollateral,
            shares,
            q.fee,
            q.postYesPriceE6
        );
        return q.netCollateral;
    }

    function escalate(
        uint256 claimId,
        bool hasAssertedOutcome,
        Outcome assertedOutcome
    ) public payable nonReentrant {
        _enforceAgentGuardrails(msg.sender, msg.value);
        _escalateInternal(claimId, hasAssertedOutcome, assertedOutcome);
    }

    function agentEscalate(
        uint256 claimId,
        bool hasAssertedOutcome,
        Outcome assertedOutcome,
        string calldata hcsAuditRef
    ) external payable nonReentrant {
        _enforceAgentGuardrails(msg.sender, msg.value);
        uint64 epoch = _claims[claimId].currentEpoch;
        _escalateInternal(claimId, hasAssertedOutcome, assertedOutcome);
        emit AgentActionExecuted(msg.sender, claimId, epoch, "ESCALATE", escalationBond, hcsAuditRef);
    }

    function _escalateInternal(
        uint256 claimId,
        bool hasAssertedOutcome,
        Outcome assertedOutcome
    ) internal {
        Claim storage claim = _claims[claimId];
        require(claim.id != 0, "Claim not found");
        uint64 epoch = claim.currentEpoch;
        Market storage m = _markets[claimId][epoch];
        require(m.status == MarketStatus.Open, "Market not open");
        require(msg.value >= escalationBond, "Bond below escalationBond");

        (uint32 snapYes, ) = priceE6(m.yesReserve, m.noReserve);
        Outcome side = hasAssertedOutcome
            ? assertedOutcome
            : (snapYes >= 500_000 ? Outcome.No : Outcome.Yes);

        m.status = MarketStatus.Escalated;
        m.challenger = msg.sender;
        m.challengerSide = side;
        m.challengerBond = escalationBond;
        m.escalatedAt = uint64(block.timestamp);
        m.snapYesPriceE6 = snapYes;
        claim.status = MarketStatus.Escalated;

        uint256 excess = msg.value - escalationBond;
        if (excess > 0) {
            _safeSendHbar(msg.sender, excess);
        }

        emit ClaimEscalated(claimId, epoch, msg.sender, side, escalationBond, snapYes);
    }

    function submitRuling(
        uint256 claimId,
        Verdict verdict,
        string calldata attestationHash
    ) external onlyResolver {
        require(verdict != Verdict.None, "Invalid verdict");
        require(bytes(attestationHash).length > 0 && bytes(attestationHash).length <= 256, "Invalid attestationHash");

        Claim storage claim = _claims[claimId];
        require(claim.id != 0, "Claim not found");
        uint64 epoch = claim.currentEpoch;
        Market storage m = _markets[claimId][epoch];
        require(m.status == MarketStatus.Escalated, "Market not Escalated");

        uint64 nowSec = uint64(block.timestamp);
        uint64 deadline = nowSec + challengeWindowSec;

        m.status = MarketStatus.Ruled;
        m.verdict = verdict;
        m.attestationHash = attestationHash;
        m.ruledAt = nowSec;
        m.challengeDeadline = deadline;
        claim.status = MarketStatus.Ruled;

        emit RulingSubmitted(claimId, epoch, msg.sender, verdict, attestationHash, deadline);
    }

    function challengeRuling(
        uint256 claimId,
        bool hasAssertedOutcome,
        Outcome assertedOutcome
    ) external payable nonReentrant {
        Claim storage claim = _claims[claimId];
        require(claim.id != 0, "Claim not found");
        uint64 epoch = claim.currentEpoch;
        Market storage m = _markets[claimId][epoch];
        require(m.status == MarketStatus.Ruled, "Market not Ruled");
        require(m.counterChallenger == address(0), "Already challenged");
        require(block.timestamp < m.challengeDeadline, "Challenge window expired");

        uint256 minCounterBond = escalationBond * 2;
        require(msg.value >= minCounterBond, "Counter bond below 2x escalationBond");

        Outcome side;
        if (hasAssertedOutcome) {
            side = assertedOutcome;
        } else if (m.verdict == Verdict.True) {
            side = Outcome.No;
        } else {
            side = Outcome.Yes;
        }

        if (m.verdict == Verdict.True) {
            require(side != Outcome.Yes, "Must assert opposite of ruling");
        } else if (m.verdict == Verdict.False) {
            require(side != Outcome.No, "Must assert opposite of ruling");
        }

        m.counterChallenger = msg.sender;
        m.counterSide = side;
        m.counterBond = minCounterBond;
        m.status = MarketStatus.Escalated;
        m.verdict = Verdict.None;
        m.attestationHash = "";
        m.ruledAt = 0;
        m.challengeDeadline = 0;
        claim.status = MarketStatus.Escalated;

        uint256 excess = msg.value - minCounterBond;
        if (excess > 0) {
            _safeSendHbar(msg.sender, excess);
        }

        emit RulingChallenged(claimId, epoch, msg.sender, side, minCounterBond);
    }

    function settle(uint256 claimId) external nonReentrant {
        Claim storage claim = _claims[claimId];
        require(claim.id != 0, "Claim not found");
        uint64 epoch = claim.currentEpoch;
        Market storage m = _markets[claimId][epoch];
        require(m.status == MarketStatus.Ruled, "Market not Ruled");
        require(block.timestamp >= m.challengeDeadline, "Challenge window active");

        Verdict verdict = m.verdict;
        bool hasWinnerSide = (verdict == Verdict.True || verdict == Verdict.False);
        Outcome winSide = verdict == Verdict.True ? Outcome.Yes : Outcome.No;

        bool challengerWon = hasWinnerSide && m.challenger != address(0) && m.challengerSide == winSide;
        bool counterWon = hasWinnerSide && m.counterChallenger != address(0) && m.counterSide == winSide;
        uint256 winnersCount = (challengerWon ? 1 : 0) + (counterWon ? 1 : 0);

        uint256 totalRewardPool = winnersCount > 0
            ? (m.feePool * CHALLENGER_REWARD_BPS) / BPS_DENOMINATOR
            : 0;
        uint256 rewardAllocated = 0;
        uint256 slashedTotal = 0;

        uint256 challengerPayout = 0;
        uint256 counterPayout = 0;

        if (m.challenger != address(0)) {
            if (verdict == Verdict.Unresolved) {
                challengerPayout = m.challengerBond;
            } else if (challengerWon) {
                uint256 rew = winnersCount == 2 ? totalRewardPool / 2 : totalRewardPool;
                rewardAllocated += rew;
                challengerPayout = m.challengerBond + rew;
            } else {
                slashedTotal += m.challengerBond;
            }
        }

        if (m.counterChallenger != address(0)) {
            if (verdict == Verdict.Unresolved) {
                counterPayout = m.counterBond;
            } else if (counterWon) {
                uint256 rew = totalRewardPool - rewardAllocated;
                rewardAllocated += rew;
                counterPayout = m.counterBond + rew;
            } else {
                slashedTotal += m.counterBond;
            }
        }

        juryCostFund += slashedTotal;
        uint256 leftoverFee = m.feePool - rewardAllocated;
        m.feePool = 0;

        uint256 traderLiability;
        if (verdict == Verdict.True) {
            traderLiability = m.outstandingYes;
        } else if (verdict == Verdict.False) {
            traderLiability = m.outstandingNo;
        } else {
            uint256 pYes = uint256(m.snapYesPriceE6);
            uint256 pNo = PRICE_SCALE - pYes;
            traderLiability =
                (m.outstandingYes * pYes) /
                PRICE_SCALE +
                (m.outstandingNo * pNo) /
                PRICE_SCALE;
        }

        require(m.collateralVault >= traderLiability, "Vault solvency invariant");
        uint256 retainedFromVault = m.collateralVault - traderLiability;
        m.collateralVault = traderLiability;

        uint256 nextSeed = retainedFromVault + leftoverFee;
        uint64 nowSec = uint64(block.timestamp);
        m.status = MarketStatus.Settled;
        m.settledAt = nowSec;

        uint64 nextEpochOpened = 0;
        if (nextSeed >= MIN_SEED_LIQUIDITY) {
            uint64 nextEpoch = epoch + 1;
            m.retainedLiquidity = nextSeed;
            _initFreshMarket(claimId, nextEpoch, nextSeed, nowSec, claim.epochLength);
            claim.currentEpoch = nextEpoch;
            claim.status = MarketStatus.Open;
            nextEpochOpened = nextEpoch;
        } else {
            m.retainedLiquidity = 0;
            juryCostFund += nextSeed;
            claim.status = MarketStatus.Settled;
        }

        if (challengerPayout > 0) {
            _safeSendHbar(m.challenger, challengerPayout);
        }
        if (counterPayout > 0) {
            _safeSendHbar(m.counterChallenger, counterPayout);
        }

        emit EpochSettled(
            claimId,
            epoch,
            verdict,
            traderLiability,
            m.retainedLiquidity,
            nextEpochOpened
        );
    }

    function advanceEpoch(uint256 claimId) external returns (uint64 nextEpoch) {
        Claim storage claim = _claims[claimId];
        require(claim.id != 0, "Claim not found");
        uint64 epoch = claim.currentEpoch;
        Market storage m = _markets[claimId][epoch];
        require(m.status == MarketStatus.Open, "Market not Open");
        require(block.timestamp >= m.epochEnd, "Epoch has not ended");
        require(
            m.outstandingYes == 0 && m.outstandingNo == 0,
            "Open positions exist; escalate to settle"
        );

        uint256 nextSeed = m.collateralVault + m.feePool;
        require(nextSeed >= MIN_SEED_LIQUIDITY, "Insufficient liquidity");

        uint64 nowSec = uint64(block.timestamp);
        m.collateralVault = 0;
        m.feePool = 0;
        m.status = MarketStatus.Settled;
        m.settledAt = nowSec;
        m.retainedLiquidity = nextSeed;

        nextEpoch = epoch + 1;
        _initFreshMarket(claimId, nextEpoch, nextSeed, nowSec, claim.epochLength);
        claim.currentEpoch = nextEpoch;
        claim.status = MarketStatus.Open;

        emit EpochAdvanced(claimId, epoch, nextEpoch, nextSeed);
    }

    function redeem(uint256 claimId, uint64 epoch) external nonReentrant returns (uint256 payout) {
        Claim storage claim = _claims[claimId];
        require(claim.id != 0, "Claim not found");

        uint64 targetEpoch = epoch;
        if (targetEpoch == 0) {
            uint64 cur = claim.currentEpoch;
            if (_markets[claimId][cur].status == MarketStatus.Settled) {
                targetEpoch = cur;
            } else {
                require(cur > 1, "No settled epoch");
                targetEpoch = cur - 1;
            }
        }

        Market storage m = _markets[claimId][targetEpoch];
        require(m.status == MarketStatus.Settled, "Epoch not Settled");

        Position storage pos = _positions[claimId][targetEpoch][msg.sender];
        uint256 yShares = pos.yesShares;
        uint256 nShares = pos.noShares;
        require(yShares > 0 || nShares > 0, "No shares to redeem");

        if (m.verdict == Verdict.True) {
            payout = yShares;
        } else if (m.verdict == Verdict.False) {
            payout = nShares;
        } else {
            uint256 pYes = uint256(m.snapYesPriceE6);
            uint256 pNo = PRICE_SCALE - pYes;
            payout = (yShares * pYes) / PRICE_SCALE + (nShares * pNo) / PRICE_SCALE;
        }

        pos.yesShares = 0;
        pos.noShares = 0;
        if (yShares > 0) m.outstandingYes -= yShares;
        if (nShares > 0) m.outstandingNo -= nShares;
        if (payout > m.collateralVault) payout = m.collateralVault;
        m.collateralVault -= payout;

        require(payout > 0, "No winning payout");
        _safeSendHbar(msg.sender, payout);

        emit SharesRedeemed(claimId, targetEpoch, msg.sender, payout);
    }

    function setPageHash(uint256 claimId, string calldata hash) external onlyResolverOrOwner {
        Claim storage claim = _claims[claimId];
        require(claim.id != 0, "Claim not found");
        require(bytes(hash).length > 0 && bytes(hash).length <= 128, "Invalid hash");
        claim.pageHash = hash;
        claim.pageHashUpdatedAt = uint64(block.timestamp);
        emit PageHashUpdated(claimId, hash, claim.pageHashUpdatedAt);
    }

    function withdrawRefund() external nonReentrant {
        uint256 amount = claimableRefunds[msg.sender];
        require(amount > 0, "No claimable refund");
        claimableRefunds[msg.sender] = 0;
        _safeSendHbar(msg.sender, amount);
    }

    // ---- Admin & Agent Guardrails ----

    function registerAgent(
        address agent,
        string calldata name,
        uint256 maxTradeWei,
        uint256 dailyLimitWei
    ) external onlyOwner {
        require(agent != address(0), "Invalid agent");
        require(maxTradeWei > 0 && dailyLimitWei >= maxTradeWei, "Invalid limits");
        AgentPolicy storage p = agentPolicies[agent];
        p.registered = true;
        p.paused = false;
        p.name = name;
        p.maxTradeWei = maxTradeWei;
        p.dailyLimitWei = dailyLimitWei;
        if (p.windowStart == 0) {
            p.windowStart = uint64(block.timestamp);
        }
        emit AgentPolicyUpdated(agent, name, maxTradeWei, dailyLimitWei, false);
    }

    function setAgentPaused(address agent, bool paused) external onlyOwner {
        AgentPolicy storage p = agentPolicies[agent];
        require(p.registered, "Agent not registered");
        p.paused = paused;
        emit AgentPolicyUpdated(agent, p.name, p.maxTradeWei, p.dailyLimitWei, paused);
    }

    function setHcsTopicId(string calldata _hcsTopicId) external onlyOwner {
        hcsTopicId = _hcsTopicId;
    }

    function setOwner(address newOwner) external onlyOwner {
        require(newOwner != address(0), "Invalid owner");
        owner = newOwner;
    }

    function setResolver(address newResolver) external onlyOwner {
        require(newResolver != address(0), "Invalid resolver");
        resolver = newResolver;
    }

    function updateConfig(
        uint16 _feeBps,
        uint256 _escalationBond,
        uint64 _challengeWindowSec
    ) external onlyOwner {
        require(_feeBps <= MAX_FEE_BPS, "feeBps exceeds MAX_FEE_BPS");
        require(_escalationBond > 0, "escalationBond must be positive");
        feeBps = _feeBps;
        escalationBond = _escalationBond;
        challengeWindowSec = _challengeWindowSec;
    }

    function withdrawJuryFund(address recipient, uint256 amount) external onlyOwner nonReentrant {
        require(recipient != address(0), "Invalid recipient");
        require(amount > 0 && amount <= juryCostFund, "Invalid amount");
        juryCostFund -= amount;
        _safeSendHbar(recipient, amount);
    }

    // ---- View Helpers ----

    function getConfig() external view returns (ConfigView memory) {
        return ConfigView({
            owner: owner,
            resolver: resolver,
            feeBps: feeBps,
            escalationBond: escalationBond,
            challengeWindowSec: challengeWindowSec,
            juryCostFund: juryCostFund,
            nextClaimId: nextClaimId,
            hcsTopicId: hcsTopicId
        });
    }

    function getClaimsCount() external view returns (uint256) {
        return nextClaimId - 1;
    }

    function getClaim(uint256 claimId) external view returns (Claim memory) {
        return _claims[claimId];
    }

    function getClaims(uint256 fromIndex, uint256 limit) external view returns (Claim[] memory result) {
        uint256 total = nextClaimId - 1;
        if (fromIndex >= total || limit == 0) {
            return new Claim[](0);
        }
        uint256 end = fromIndex + limit;
        if (end > total) end = total;
        uint256 len = end - fromIndex;
        result = new Claim[](len);
        for (uint256 i = 0; i < len; i++) {
            result[i] = _claims[fromIndex + 1 + i];
        }
    }

    function getMarket(uint256 claimId, uint64 epoch) external view returns (Market memory) {
        uint64 target = epoch == 0 ? _claims[claimId].currentEpoch : epoch;
        return _markets[claimId][target];
    }

    function getPosition(
        uint256 claimId,
        uint64 epoch,
        address account
    ) external view returns (Position memory) {
        uint64 target = epoch == 0 ? _claims[claimId].currentEpoch : epoch;
        return _positions[claimId][target][account];
    }

    function getPrice(uint256 claimId, uint64 epoch) external view returns (uint32 yesP, uint32 noP) {
        uint64 target = epoch == 0 ? _claims[claimId].currentEpoch : epoch;
        Market storage m = _markets[claimId][target];
        return priceE6(m.yesReserve, m.noReserve);
    }

    // ---- Internal Helpers ----

    function _initFreshMarket(
        uint256 claimId,
        uint64 epoch,
        uint256 seedLiquidity,
        uint64 nowSec,
        uint64 epochLength
    ) internal {
        Market storage m = _markets[claimId][epoch];
        m.claimId = claimId;
        m.epoch = epoch;
        m.yesReserve = seedLiquidity;
        m.noReserve = seedLiquidity;
        m.collateralVault = seedLiquidity;
        m.feeBps = feeBps;
        m.openedAt = nowSec;
        m.epochEnd = nowSec + epochLength;
        m.status = MarketStatus.Open;
    }

    function _enforceAgentGuardrails(address actor, uint256 valueWei) internal {
        AgentPolicy storage p = agentPolicies[actor];
        if (!p.registered) return;
        require(!p.paused, "Agent is paused");
        require(valueWei <= p.maxTradeWei, "Exceeds agent maxTradeWei");
        if (block.timestamp >= p.windowStart + 1 days) {
            p.windowStart = uint64(block.timestamp);
            p.spentToday = 0;
        }
        require(p.spentToday + valueWei <= p.dailyLimitWei, "Exceeds agent dailyLimitWei");
        p.spentToday += valueWei;
    }

    function _safeSendHbar(address recipient, uint256 amount) internal {
        if (amount == 0) return;
        (bool ok, ) = payable(recipient).call{value: amount}("");
        if (!ok) {
            claimableRefunds[recipient] += amount;
            emit TransferFailedRefundCredited(recipient, amount);
        }
    }
}
