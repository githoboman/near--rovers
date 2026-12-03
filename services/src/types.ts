export type Outcome = "Yes" | "No";
export type Verdict = "True" | "False" | "Unresolved";
export type ClaimStatus = "Open" | "Escalated" | "Ruled" | "Settled";
export type MarketStatus = "Open" | "Escalated" | "Ruled" | "Settled";

export interface ContractConfigView {
  owner_id: string;
  resolver_account_id: string;
  collateral_asset: string;
  fee_bps: number;
  escalation_bond: string;
  challenge_window_sec: number;
  jury_cost_fund: string;
  next_claim_id: number;
  hcs_topic_id: string;
}

export interface ClaimView {
  id: number;
  creator: string;
  text: string;
  text_hash: string;
  evidence_uris: string[];
  category: string;
  epoch_length: string; // seconds as string
  current_epoch: number;
  status: ClaimStatus;
  page_hash: string | null;
  page_hash_updated_at: string | null;
  created_at: string; // unix seconds as string
}

export interface MarketView {
  claim_id: number;
  epoch: number;
  yes_reserve: string;
  no_reserve: string;
  collateral_vault: string;
  outstanding_yes: string;
  outstanding_no: string;
  fee_pool: string;
  fee_bps: number;
  opened_at: string;
  epoch_end: string;
  status: MarketStatus;
  yes_price_e6: number;
  no_price_e6: number;
  challenger: string | null;
  challenger_side: Outcome | null;
  challenger_bond: string;
  counter_challenger: string | null;
  counter_side: Outcome | null;
  counter_bond: string;
  escalated_at: string | null;
  snap_yes_price_e6: number | null;
  verdict: Verdict | null;
  attestation_hash: string | null;
  ruled_at: string | null;
  challenge_deadline: string | null;
  settled_at: string | null;
  retained_liquidity: string;
}

export interface PriceQuote {
  yes_price_e6: number;
  no_price_e6: number;
}

export interface PriceHistoryPoint {
  claim_id: number;
  epoch: number;
  timestamp_ms: number;
  yes_price_e6: number;
  no_price_e6: number;
  yes_reserve: string;
  no_reserve: string;
  fee_pool: string;
  trigger_event: string;
}

export interface HcsAuditReceipt {
  topicId: string | null;
  sequenceNumber: string | null;
  consensusTimestamp: string | null;
  payloadHash: string;
  hashscanUrl: string | null;
  mode: "hedera-hcs" | "local-hash";
}

export interface JuryModelVoteRecord {
  model: string;
  persona: string;
  vote: Verdict | "Abstain";
  confidence: number;
  reasoning: string;
  requestHash: string;
  responseHash: string;
  error: string | null;
}

export interface JuryRulingRecord {
  id?: number;
  claim_id: number;
  epoch: number;
  ruling_round?: number;
  verdict: Verdict;
  supermajority_count: number;
  total_models: number;
  required_majority: number;
  evidence_packet_json: string;
  evidence_hash: string;
  attestation_bundle_json: string;
  attestation_hash: string;
  hcs_topic_id: string | null;
  hcs_sequence_number: string | null;
  submitted_tx_hash: string | null;
  mode: "gemini-jury-hcs" | "fallback-unverified";
  created_at: number;
  votes: JuryModelVoteRecord[];
}

export interface AnnotatedSentence {
  text: string;
  confidenceE6: number;
  band: "high" | "contested" | "low";
  citation?: string;
}

export interface GeneratedPageRecord {
  id?: number;
  claim_id: number;
  epoch: number;
  yes_price_e6: number;
  no_price_e6: number;
  snapshot_json: string;
  prompt: string;
  prompt_hash: string;
  model: string;
  summary: string;
  markdown: string;
  sentences: AnnotatedSentence[];
  page_hash: string;
  mode: "gemini-ai" | "local-template-fallback";
  submitted_tx_hash: string | null;
  created_at: number;
}

export type AgentActionType = "BUY" | "ESCALATE" | "HOLD" | "PENDING_APPROVAL" | "BLOCKED_GUARDRAIL";

export interface AgentDecisionRecord {
  id?: number;
  agent_id: string;
  agent_name: string;
  strategy: string;
  claim_id: number;
  epoch: number;
  market_yes_price_e6: number;
  estimated_fair_yes_e6: number;
  edge_bps: number;
  confidence: number;
  action: AgentActionType;
  outcome: Outcome | null;
  amount_hbar: string;
  reasoning: string;
  evidence_summary: string;
  guardrail_note: string | null;
  tx_hash: string | null;
  hcs_topic_id: string | null;
  hcs_sequence_number: string | null;
  hcs_hashscan_url: string | null;
  created_at: number;
}

export interface PendingApprovalRecord {
  id?: number;
  agent_id: string;
  agent_name: string;
  claim_id: number;
  epoch: number;
  action: "BUY" | "ESCALATE";
  outcome: Outcome;
  amount_hbar: string;
  estimated_fair_yes_e6: number;
  market_yes_price_e6: number;
  confidence: number;
  reasoning: string;
  hcs_audit_ref: string;
  status: "pending" | "approved" | "rejected" | "executed";
  tx_hash: string | null;
  created_at: number;
  resolved_at: number | null;
}
