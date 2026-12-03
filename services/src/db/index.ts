import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  AgentDecisionRecord,
  AnnotatedSentence,
  ClaimView,
  GeneratedPageRecord,
  JuryModelVoteRecord,
  JuryRulingRecord,
  MarketView,
  Outcome,
  PendingApprovalRecord,
  PriceHistoryPoint,
  Verdict,
} from "../types.ts";

export interface StoredClaimRow extends ClaimView {
  updated_at: number;
}

export class PerpetuaDatabase {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS claims (
        id INTEGER PRIMARY KEY,
        creator TEXT NOT NULL,
        text TEXT NOT NULL,
        text_hash TEXT NOT NULL,
        evidence_uris_json TEXT NOT NULL,
        category TEXT NOT NULL,
        created_at TEXT NOT NULL,
        epoch_length TEXT NOT NULL,
        current_epoch INTEGER NOT NULL,
        status TEXT NOT NULL,
        page_hash TEXT,
        page_hash_updated_at TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS markets (
        claim_id INTEGER NOT NULL,
        epoch INTEGER NOT NULL,
        yes_reserve TEXT NOT NULL,
        no_reserve TEXT NOT NULL,
        collateral_vault TEXT NOT NULL,
        outstanding_yes TEXT NOT NULL,
        outstanding_no TEXT NOT NULL,
        fee_pool TEXT NOT NULL,
        fee_bps INTEGER NOT NULL,
        opened_at TEXT NOT NULL,
        epoch_end TEXT NOT NULL,
        status TEXT NOT NULL,
        yes_price_e6 INTEGER NOT NULL,
        no_price_e6 INTEGER NOT NULL,
        challenger TEXT,
        challenger_side TEXT,
        challenger_bond TEXT NOT NULL,
        counter_challenger TEXT,
        counter_side TEXT,
        counter_bond TEXT NOT NULL,
        escalated_at TEXT,
        snap_yes_price_e6 INTEGER,
        verdict TEXT,
        attestation_hash TEXT,
        ruled_at TEXT,
        challenge_deadline TEXT,
        settled_at TEXT,
        retained_liquidity TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (claim_id, epoch)
      );

      CREATE TABLE IF NOT EXISTS price_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        claim_id INTEGER NOT NULL,
        epoch INTEGER NOT NULL,
        timestamp_ms INTEGER NOT NULL,
        yes_price_e6 INTEGER NOT NULL,
        no_price_e6 INTEGER NOT NULL,
        yes_reserve TEXT NOT NULL,
        no_reserve TEXT NOT NULL,
        fee_pool TEXT NOT NULL,
        trigger_event TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_price_history_claim_epoch
        ON price_history (claim_id, epoch, timestamp_ms);

      CREATE TABLE IF NOT EXISTS jury_rulings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        claim_id INTEGER NOT NULL,
        epoch INTEGER NOT NULL,
        ruling_round INTEGER NOT NULL DEFAULT 1,
        verdict TEXT NOT NULL,
        supermajority_count INTEGER NOT NULL,
        total_models INTEGER NOT NULL,
        required_majority INTEGER NOT NULL,
        evidence_packet_json TEXT NOT NULL,
        evidence_hash TEXT NOT NULL,
        attestation_bundle_json TEXT NOT NULL,
        attestation_hash TEXT NOT NULL,
        hcs_topic_id TEXT,
        hcs_sequence_number TEXT,
        submitted_tx_hash TEXT,
        mode TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_jury_rulings_claim_epoch_round
        ON jury_rulings (claim_id, epoch, ruling_round);

      CREATE TABLE IF NOT EXISTS jury_model_outputs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ruling_id INTEGER NOT NULL REFERENCES jury_rulings(id) ON DELETE CASCADE,
        model TEXT NOT NULL,
        persona TEXT NOT NULL,
        vote TEXT NOT NULL,
        confidence INTEGER NOT NULL,
        reasoning TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        response_hash TEXT NOT NULL,
        error TEXT
      );

      CREATE TABLE IF NOT EXISTS generated_pages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        claim_id INTEGER NOT NULL,
        epoch INTEGER NOT NULL,
        yes_price_e6 INTEGER NOT NULL,
        no_price_e6 INTEGER NOT NULL,
        snapshot_json TEXT NOT NULL,
        prompt TEXT NOT NULL,
        prompt_hash TEXT NOT NULL,
        model TEXT NOT NULL,
        summary TEXT NOT NULL,
        markdown TEXT NOT NULL,
        sentences_json TEXT NOT NULL,
        page_hash TEXT NOT NULL,
        mode TEXT NOT NULL,
        submitted_tx_hash TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_generated_pages_claim
        ON generated_pages (claim_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS agent_decisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        strategy TEXT NOT NULL,
        claim_id INTEGER NOT NULL,
        epoch INTEGER NOT NULL,
        market_yes_price_e6 INTEGER NOT NULL,
        estimated_fair_yes_e6 INTEGER NOT NULL,
        edge_bps INTEGER NOT NULL,
        confidence INTEGER NOT NULL,
        action TEXT NOT NULL,
        outcome TEXT,
        amount_hbar TEXT NOT NULL,
        reasoning TEXT NOT NULL,
        evidence_summary TEXT NOT NULL,
        guardrail_note TEXT,
        tx_hash TEXT,
        hcs_topic_id TEXT,
        hcs_sequence_number TEXT,
        hcs_hashscan_url TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_decisions_created
        ON agent_decisions (created_at DESC);

      CREATE TABLE IF NOT EXISTS pending_approvals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        claim_id INTEGER NOT NULL,
        epoch INTEGER NOT NULL,
        action TEXT NOT NULL,
        outcome TEXT NOT NULL,
        amount_hbar TEXT NOT NULL,
        estimated_fair_yes_e6 INTEGER NOT NULL,
        market_yes_price_e6 INTEGER NOT NULL,
        confidence INTEGER NOT NULL,
        reasoning TEXT NOT NULL,
        hcs_audit_ref TEXT NOT NULL,
        status TEXT NOT NULL,
        tx_hash TEXT,
        created_at INTEGER NOT NULL,
        resolved_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS indexer_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }

  close(): void {
    this.db.close();
  }

  setKv(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO indexer_state (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  }

  getKv(key: string): string | null {
    const row = this.db
      .prepare(`SELECT value FROM indexer_state WHERE key = ?`)
      .get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  upsertClaim(claim: ClaimView): void {
    this.db
      .prepare(
        `INSERT INTO claims (
          id, creator, text, text_hash, evidence_uris_json, category,
          created_at, epoch_length, current_epoch, status, page_hash,
          page_hash_updated_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          creator = excluded.creator,
          text = excluded.text,
          text_hash = excluded.text_hash,
          evidence_uris_json = excluded.evidence_uris_json,
          category = excluded.category,
          created_at = excluded.created_at,
          epoch_length = excluded.epoch_length,
          current_epoch = excluded.current_epoch,
          status = excluded.status,
          page_hash = excluded.page_hash,
          page_hash_updated_at = excluded.page_hash_updated_at,
          updated_at = excluded.updated_at`,
      )
      .run(
        claim.id,
        claim.creator,
        claim.text,
        claim.text_hash,
        JSON.stringify(claim.evidence_uris),
        claim.category,
        claim.created_at,
        claim.epoch_length,
        claim.current_epoch,
        claim.status,
        claim.page_hash,
        claim.page_hash_updated_at,
        Date.now(),
      );
  }

  private mapClaimRow(row: Record<string, unknown>): StoredClaimRow {
    return {
      id: Number(row.id),
      creator: String(row.creator),
      text: String(row.text),
      text_hash: String(row.text_hash),
      evidence_uris: JSON.parse(String(row.evidence_uris_json)) as string[],
      category: String(row.category),
      created_at: String(row.created_at),
      epoch_length: String(row.epoch_length),
      current_epoch: Number(row.current_epoch),
      status: String(row.status) as ClaimView["status"],
      page_hash: row.page_hash == null ? null : String(row.page_hash),
      page_hash_updated_at:
        row.page_hash_updated_at == null ? null : String(row.page_hash_updated_at),
      updated_at: Number(row.updated_at),
    };
  }

  listClaims(): StoredClaimRow[] {
    const rows = this.db
      .prepare(`SELECT * FROM claims ORDER BY id ASC`)
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapClaimRow(r));
  }

  getClaim(claimId: number): StoredClaimRow | null {
    const row = this.db
      .prepare(`SELECT * FROM claims WHERE id = ?`)
      .get(claimId) as Record<string, unknown> | undefined;
    return row ? this.mapClaimRow(row) : null;
  }

  upsertMarket(market: MarketView): void {
    this.db
      .prepare(
        `INSERT INTO markets (
          claim_id, epoch, yes_reserve, no_reserve, collateral_vault,
          outstanding_yes, outstanding_no, fee_pool, fee_bps, opened_at,
          epoch_end, status, yes_price_e6, no_price_e6, challenger,
          challenger_side, challenger_bond, counter_challenger, counter_side,
          counter_bond, escalated_at, snap_yes_price_e6, verdict,
          attestation_hash, ruled_at, challenge_deadline, settled_at,
          retained_liquidity, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(claim_id, epoch) DO UPDATE SET
          yes_reserve = excluded.yes_reserve,
          no_reserve = excluded.no_reserve,
          collateral_vault = excluded.collateral_vault,
          outstanding_yes = excluded.outstanding_yes,
          outstanding_no = excluded.outstanding_no,
          fee_pool = excluded.fee_pool,
          fee_bps = excluded.fee_bps,
          opened_at = excluded.opened_at,
          epoch_end = excluded.epoch_end,
          status = excluded.status,
          yes_price_e6 = excluded.yes_price_e6,
          no_price_e6 = excluded.no_price_e6,
          challenger = excluded.challenger,
          challenger_side = excluded.challenger_side,
          challenger_bond = excluded.challenger_bond,
          counter_challenger = excluded.counter_challenger,
          counter_side = excluded.counter_side,
          counter_bond = excluded.counter_bond,
          escalated_at = excluded.escalated_at,
          snap_yes_price_e6 = excluded.snap_yes_price_e6,
          verdict = excluded.verdict,
          attestation_hash = excluded.attestation_hash,
          ruled_at = excluded.ruled_at,
          challenge_deadline = excluded.challenge_deadline,
          settled_at = excluded.settled_at,
          retained_liquidity = excluded.retained_liquidity,
          updated_at = excluded.updated_at`,
      )
      .run(
        market.claim_id,
        market.epoch,
        market.yes_reserve,
        market.no_reserve,
        market.collateral_vault,
        market.outstanding_yes,
        market.outstanding_no,
        market.fee_pool,
        market.fee_bps,
        market.opened_at,
        market.epoch_end,
        market.status,
        market.yes_price_e6,
        market.no_price_e6,
        market.challenger,
        market.challenger_side,
        market.challenger_bond,
        market.counter_challenger,
        market.counter_side,
        market.counter_bond,
        market.escalated_at,
        market.snap_yes_price_e6,
        market.verdict,
        market.attestation_hash,
        market.ruled_at,
        market.challenge_deadline,
        market.settled_at,
        market.retained_liquidity,
        Date.now(),
      );
  }

  getMarket(claimId: number, epoch: number): MarketView | null {
    const row = this.db
      .prepare(`SELECT * FROM markets WHERE claim_id = ? AND epoch = ?`)
      .get(claimId, epoch) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      claim_id: Number(row.claim_id),
      epoch: Number(row.epoch),
      yes_reserve: String(row.yes_reserve),
      no_reserve: String(row.no_reserve),
      collateral_vault: String(row.collateral_vault),
      outstanding_yes: String(row.outstanding_yes),
      outstanding_no: String(row.outstanding_no),
      fee_pool: String(row.fee_pool),
      fee_bps: Number(row.fee_bps),
      opened_at: String(row.opened_at),
      epoch_end: String(row.epoch_end),
      status: String(row.status) as MarketView["status"],
      yes_price_e6: Number(row.yes_price_e6),
      no_price_e6: Number(row.no_price_e6),
      challenger: row.challenger == null ? null : String(row.challenger),
      challenger_side:
        row.challenger_side == null ? null : (String(row.challenger_side) as Outcome),
      challenger_bond: String(row.challenger_bond),
      counter_challenger:
        row.counter_challenger == null ? null : String(row.counter_challenger),
      counter_side:
        row.counter_side == null ? null : (String(row.counter_side) as Outcome),
      counter_bond: String(row.counter_bond),
      escalated_at: row.escalated_at == null ? null : String(row.escalated_at),
      snap_yes_price_e6:
        row.snap_yes_price_e6 == null ? null : Number(row.snap_yes_price_e6),
      verdict: row.verdict == null ? null : (String(row.verdict) as Verdict),
      attestation_hash:
        row.attestation_hash == null ? null : String(row.attestation_hash),
      ruled_at: row.ruled_at == null ? null : String(row.ruled_at),
      challenge_deadline:
        row.challenge_deadline == null ? null : String(row.challenge_deadline),
      settled_at: row.settled_at == null ? null : String(row.settled_at),
      retained_liquidity: String(row.retained_liquidity),
    };
  }

  recordPricePointIfChanged(pt: PriceHistoryPoint): boolean {
    const last = this.db
      .prepare(
        `SELECT yes_price_e6, yes_reserve, no_reserve FROM price_history
         WHERE claim_id = ? AND epoch = ? ORDER BY id DESC LIMIT 1`,
      )
      .get(pt.claim_id, pt.epoch) as
      | { yes_price_e6: number; yes_reserve: string; no_reserve: string }
      | undefined;

    if (
      last &&
      last.yes_price_e6 === pt.yes_price_e6 &&
      last.yes_reserve === pt.yes_reserve &&
      last.no_reserve === pt.no_reserve
    ) {
      return false;
    }

    this.db
      .prepare(
        `INSERT INTO price_history (
          claim_id, epoch, timestamp_ms, yes_price_e6, no_price_e6,
          yes_reserve, no_reserve, fee_pool, trigger_event
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        pt.claim_id,
        pt.epoch,
        pt.timestamp_ms,
        pt.yes_price_e6,
        pt.no_price_e6,
        pt.yes_reserve,
        pt.no_reserve,
        pt.fee_pool,
        pt.trigger_event,
      );
    return true;
  }

  getPriceHistory(claimId: number, epoch: number): PriceHistoryPoint[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM price_history WHERE claim_id = ? AND epoch = ? ORDER BY timestamp_ms ASC, id ASC`,
      )
      .all(claimId, epoch) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      claim_id: Number(r.claim_id),
      epoch: Number(r.epoch),
      timestamp_ms: Number(r.timestamp_ms),
      yes_price_e6: Number(r.yes_price_e6),
      no_price_e6: Number(r.no_price_e6),
      yes_reserve: String(r.yes_reserve),
      no_reserve: String(r.no_reserve),
      fee_pool: String(r.fee_pool),
      trigger_event: String(r.trigger_event),
    }));
  }

  saveJuryRuling(record: JuryRulingRecord): number {
    const round = record.ruling_round ?? 1;
    const info = this.db
      .prepare(
        `INSERT INTO jury_rulings (
          claim_id, epoch, ruling_round, verdict, supermajority_count, total_models,
          required_majority, evidence_packet_json, evidence_hash,
          attestation_bundle_json, attestation_hash, hcs_topic_id,
          hcs_sequence_number, submitted_tx_hash, mode, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(claim_id, epoch, ruling_round) DO UPDATE SET
          verdict = excluded.verdict,
          supermajority_count = excluded.supermajority_count,
          total_models = excluded.total_models,
          required_majority = excluded.required_majority,
          evidence_packet_json = excluded.evidence_packet_json,
          evidence_hash = excluded.evidence_hash,
          attestation_bundle_json = excluded.attestation_bundle_json,
          attestation_hash = excluded.attestation_hash,
          hcs_topic_id = excluded.hcs_topic_id,
          hcs_sequence_number = excluded.hcs_sequence_number,
          submitted_tx_hash = COALESCE(excluded.submitted_tx_hash, jury_rulings.submitted_tx_hash),
          mode = excluded.mode,
          created_at = excluded.created_at`,
      )
      .run(
        record.claim_id,
        record.epoch,
        round,
        record.verdict,
        record.supermajority_count,
        record.total_models,
        record.required_majority,
        record.evidence_packet_json,
        record.evidence_hash,
        record.attestation_bundle_json,
        record.attestation_hash,
        record.hcs_topic_id,
        record.hcs_sequence_number,
        record.submitted_tx_hash,
        record.mode,
        record.created_at,
      );

    const existing = this.db
      .prepare(
        `SELECT id FROM jury_rulings WHERE claim_id = ? AND epoch = ? AND ruling_round = ?`,
      )
      .get(record.claim_id, record.epoch, round) as { id: number } | undefined;
    const rulingId = existing ? existing.id : Number(info.lastInsertRowid);

    this.db.prepare(`DELETE FROM jury_model_outputs WHERE ruling_id = ?`).run(rulingId);
    const insertVote = this.db.prepare(
      `INSERT INTO jury_model_outputs (
        ruling_id, model, persona, vote, confidence, reasoning,
        request_hash, response_hash, error
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const v of record.votes) {
      insertVote.run(
        rulingId,
        v.model,
        v.persona,
        v.vote,
        v.confidence,
        v.reasoning,
        v.requestHash,
        v.responseHash,
        v.error,
      );
    }
    return rulingId;
  }

  markJuryRulingSubmitted(
    claimId: number,
    epoch: number,
    txHash: string,
    rulingRound = 1,
  ): void {
    this.db
      .prepare(
        `UPDATE jury_rulings SET submitted_tx_hash = ?
         WHERE claim_id = ? AND epoch = ? AND ruling_round = ?`,
      )
      .run(txHash, claimId, epoch, rulingRound);
  }

  getJuryRuling(
    claimId: number,
    epoch: number,
    rulingRound?: number,
  ): JuryRulingRecord | null {
    const row = (
      rulingRound !== undefined
        ? this.db
            .prepare(
              `SELECT * FROM jury_rulings WHERE claim_id = ? AND epoch = ? AND ruling_round = ?`,
            )
            .get(claimId, epoch, rulingRound)
        : this.db
            .prepare(
              `SELECT * FROM jury_rulings WHERE claim_id = ? AND epoch = ? ORDER BY ruling_round DESC LIMIT 1`,
            )
            .get(claimId, epoch)
    ) as Record<string, unknown> | undefined;

    if (!row) return null;
    const voteRows = this.db
      .prepare(`SELECT * FROM jury_model_outputs WHERE ruling_id = ? ORDER BY id ASC`)
      .all(Number(row.id)) as Array<Record<string, unknown>>;

    const votes: JuryModelVoteRecord[] = voteRows.map((v) => ({
      model: String(v.model),
      persona: String(v.persona),
      vote: String(v.vote) as JuryModelVoteRecord["vote"],
      confidence: Number(v.confidence),
      reasoning: String(v.reasoning),
      requestHash: String(v.request_hash),
      responseHash: String(v.response_hash),
      error: v.error == null ? null : String(v.error),
    }));

    return {
      id: Number(row.id),
      claim_id: Number(row.claim_id),
      epoch: Number(row.epoch),
      ruling_round: Number(row.ruling_round ?? 1),
      verdict: String(row.verdict) as Verdict,
      supermajority_count: Number(row.supermajority_count),
      total_models: Number(row.total_models),
      required_majority: Number(row.required_majority),
      evidence_packet_json: String(row.evidence_packet_json),
      evidence_hash: String(row.evidence_hash),
      attestation_bundle_json: String(row.attestation_bundle_json),
      attestation_hash: String(row.attestation_hash),
      hcs_topic_id: row.hcs_topic_id == null ? null : String(row.hcs_topic_id),
      hcs_sequence_number:
        row.hcs_sequence_number == null ? null : String(row.hcs_sequence_number),
      submitted_tx_hash:
        row.submitted_tx_hash == null ? null : String(row.submitted_tx_hash),
      mode: String(row.mode) as JuryRulingRecord["mode"],
      created_at: Number(row.created_at),
      votes,
    };
  }

  saveGeneratedPage(page: GeneratedPageRecord): number {
    const info = this.db
      .prepare(
        `INSERT INTO generated_pages (
          claim_id, epoch, yes_price_e6, no_price_e6, snapshot_json,
          prompt, prompt_hash, model, summary, markdown, sentences_json,
          page_hash, mode, submitted_tx_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        page.claim_id,
        page.epoch,
        page.yes_price_e6,
        page.no_price_e6,
        page.snapshot_json,
        page.prompt,
        page.prompt_hash,
        page.model,
        page.summary,
        page.markdown,
        JSON.stringify(page.sentences),
        page.page_hash,
        page.mode,
        page.submitted_tx_hash,
        page.created_at,
      );
    return Number(info.lastInsertRowid);
  }

  getLatestGeneratedPage(claimId: number): GeneratedPageRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM generated_pages WHERE claim_id = ? ORDER BY created_at DESC, id DESC LIMIT 1`,
      )
      .get(claimId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: Number(row.id),
      claim_id: Number(row.claim_id),
      epoch: Number(row.epoch),
      yes_price_e6: Number(row.yes_price_e6),
      no_price_e6: Number(row.no_price_e6),
      snapshot_json: String(row.snapshot_json),
      prompt: String(row.prompt),
      prompt_hash: String(row.prompt_hash),
      model: String(row.model),
      summary: String(row.summary),
      markdown: String(row.markdown),
      sentences: JSON.parse(String(row.sentences_json)) as AnnotatedSentence[],
      page_hash: String(row.page_hash),
      mode: String(row.mode) as GeneratedPageRecord["mode"],
      submitted_tx_hash:
        row.submitted_tx_hash == null ? null : String(row.submitted_tx_hash),
      created_at: Number(row.created_at),
    };
  }

  saveAgentDecision(dec: AgentDecisionRecord): number {
    const info = this.db
      .prepare(
        `INSERT INTO agent_decisions (
          agent_id, agent_name, strategy, claim_id, epoch, market_yes_price_e6,
          estimated_fair_yes_e6, edge_bps, confidence, action, outcome,
          amount_hbar, reasoning, evidence_summary, guardrail_note, tx_hash,
          hcs_topic_id, hcs_sequence_number, hcs_hashscan_url, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        dec.agent_id,
        dec.agent_name,
        dec.strategy,
        dec.claim_id,
        dec.epoch,
        dec.market_yes_price_e6,
        dec.estimated_fair_yes_e6,
        dec.edge_bps,
        dec.confidence,
        dec.action,
        dec.outcome,
        dec.amount_hbar,
        dec.reasoning,
        dec.evidence_summary,
        dec.guardrail_note,
        dec.tx_hash,
        dec.hcs_topic_id,
        dec.hcs_sequence_number,
        dec.hcs_hashscan_url,
        dec.created_at,
      );
    return Number(info.lastInsertRowid);
  }

  listAgentDecisions(limit = 50): AgentDecisionRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM agent_decisions ORDER BY created_at DESC, id DESC LIMIT ?`)
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      agent_id: String(r.agent_id),
      agent_name: String(r.agent_name),
      strategy: String(r.strategy),
      claim_id: Number(r.claim_id),
      epoch: Number(r.epoch),
      market_yes_price_e6: Number(r.market_yes_price_e6),
      estimated_fair_yes_e6: Number(r.estimated_fair_yes_e6),
      edge_bps: Number(r.edge_bps),
      confidence: Number(r.confidence),
      action: String(r.action) as AgentDecisionRecord["action"],
      outcome: r.outcome == null ? null : (String(r.outcome) as Outcome),
      amount_hbar: String(r.amount_hbar),
      reasoning: String(r.reasoning),
      evidence_summary: String(r.evidence_summary),
      guardrail_note: r.guardrail_note == null ? null : String(r.guardrail_note),
      tx_hash: r.tx_hash == null ? null : String(r.tx_hash),
      hcs_topic_id: r.hcs_topic_id == null ? null : String(r.hcs_topic_id),
      hcs_sequence_number:
        r.hcs_sequence_number == null ? null : String(r.hcs_sequence_number),
      hcs_hashscan_url:
        r.hcs_hashscan_url == null ? null : String(r.hcs_hashscan_url),
      created_at: Number(r.created_at),
    }));
  }

  getAgentSpendLast24h(agentId: string): number {
    const since = Date.now() - 86_400_000;
    const rows = this.db
      .prepare(
        `SELECT amount_hbar FROM agent_decisions
         WHERE agent_id = ? AND action IN ('BUY', 'ESCALATE') AND created_at >= ?`,
      )
      .all(agentId, since) as Array<{ amount_hbar: string }>;
    return rows.reduce((sum, r) => sum + (Number(r.amount_hbar) || 0), 0);
  }

  createPendingApproval(rec: PendingApprovalRecord): number {
    const info = this.db
      .prepare(
        `INSERT INTO pending_approvals (
          agent_id, agent_name, claim_id, epoch, action, outcome, amount_hbar,
          estimated_fair_yes_e6, market_yes_price_e6, confidence, reasoning,
          hcs_audit_ref, status, tx_hash, created_at, resolved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        rec.agent_id,
        rec.agent_name,
        rec.claim_id,
        rec.epoch,
        rec.action,
        rec.outcome,
        rec.amount_hbar,
        rec.estimated_fair_yes_e6,
        rec.market_yes_price_e6,
        rec.confidence,
        rec.reasoning,
        rec.hcs_audit_ref,
        rec.status,
        rec.tx_hash,
        rec.created_at,
        rec.resolved_at,
      );
    return Number(info.lastInsertRowid);
  }

  listPendingApprovals(status?: PendingApprovalRecord["status"]): PendingApprovalRecord[] {
    const rows = (
      status
        ? this.db
            .prepare(`SELECT * FROM pending_approvals WHERE status = ? ORDER BY created_at DESC`)
            .all(status)
        : this.db
            .prepare(`SELECT * FROM pending_approvals ORDER BY created_at DESC LIMIT 50`)
            .all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapApprovalRow(r));
  }

  getPendingApproval(id: number): PendingApprovalRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM pending_approvals WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapApprovalRow(row) : null;
  }

  updatePendingApproval(
    id: number,
    status: PendingApprovalRecord["status"],
    txHash: string | null = null,
  ): void {
    this.db
      .prepare(
        `UPDATE pending_approvals SET status = ?, tx_hash = COALESCE(?, tx_hash), resolved_at = ? WHERE id = ?`,
      )
      .run(status, txHash, Date.now(), id);
  }

  private mapApprovalRow(r: Record<string, unknown>): PendingApprovalRecord {
    return {
      id: Number(r.id),
      agent_id: String(r.agent_id),
      agent_name: String(r.agent_name),
      claim_id: Number(r.claim_id),
      epoch: Number(r.epoch),
      action: String(r.action) as "BUY" | "ESCALATE",
      outcome: String(r.outcome) as Outcome,
      amount_hbar: String(r.amount_hbar),
      estimated_fair_yes_e6: Number(r.estimated_fair_yes_e6),
      market_yes_price_e6: Number(r.market_yes_price_e6),
      confidence: Number(r.confidence),
      reasoning: String(r.reasoning),
      hcs_audit_ref: String(r.hcs_audit_ref),
      status: String(r.status) as PendingApprovalRecord["status"],
      tx_hash: r.tx_hash == null ? null : String(r.tx_hash),
      created_at: Number(r.created_at),
      resolved_at: r.resolved_at == null ? null : Number(r.resolved_at),
    };
  }
}
