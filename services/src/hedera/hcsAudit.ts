import {
  AccountId,
  Client,
  PrivateKey,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
} from "@hashgraph/sdk";
import { sha256Hex } from "../ai/geminiClient.ts";
import type { PerpetuaServiceConfig } from "../config.ts";
import type { HcsAuditReceipt } from "../types.ts";

/**
 * Publishes immutable AI agent decision logs and multi-juror rulings
 * to Hedera Consensus Service (HCS), viewable directly on HashScan.
 */
export class HcsAuditService {
  private readonly networkId: "testnet" | "mainnet";
  private readonly operatorId: string;
  private readonly operatorKey: string;
  private topicId: string;
  private client: Client | null = null;

  constructor(config: PerpetuaServiceConfig) {
    this.networkId = config.networkId;
    this.operatorId = config.hederaOperatorId;
    this.operatorKey = config.hederaOperatorKey;
    this.topicId = config.hcsTopicId;
  }

  isConfigured(): boolean {
    return Boolean(this.operatorId && this.operatorKey && this.topicId);
  }

  getTopicId(): string {
    return this.topicId;
  }

  private getClient(): Client {
    if (!this.client) {
      const client =
        this.networkId === "mainnet" ? Client.forMainnet() : Client.forTestnet();
      client.setOperator(
        AccountId.fromString(this.operatorId),
        PrivateKey.fromString(this.operatorKey),
      );
      this.client = client;
    }
    return this.client;
  }

  async createTopic(memo = "Perpetua AI DeFi Agent & Jury Audit Trail"): Promise<string> {
    if (!this.operatorId || !this.operatorKey) {
      throw new Error("HEDERA_OPERATOR_ID and HEDERA_OPERATOR_KEY are required to create an HCS topic");
    }
    const tx = await new TopicCreateTransaction().setTopicMemo(memo).execute(this.getClient());
    const receipt = await tx.getReceipt(this.getClient());
    const id = receipt.topicId?.toString();
    if (!id) throw new Error("Failed to obtain created HCS topicId");
    this.topicId = id;
    return id;
  }

  async publishAuditEvent(
    eventType: "AGENT_DECISION" | "JURY_RULING" | "APPROVAL_ACTION",
    payload: Record<string, unknown>,
  ): Promise<HcsAuditReceipt> {
    const envelope = {
      protocol: "perpetua-hedera",
      version: "1.0",
      type: eventType,
      timestamp: new Date().toISOString(),
      ...payload,
    };
    const serialized = JSON.stringify(envelope);
    const payloadHash = sha256Hex(serialized);

    if (!this.isConfigured()) {
      return {
        topicId: this.topicId || null,
        sequenceNumber: null,
        consensusTimestamp: null,
        payloadHash,
        hashscanUrl: this.topicId
          ? `https://hashscan.io/${this.networkId}/topic/${this.topicId}`
          : null,
        mode: "local-hash",
      };
    }

    try {
      // HCS messages are capped at 1024 bytes per chunk; trim verbose text cleanly if needed.
      const messageStr =
        Buffer.byteLength(serialized, "utf8") <= 960
          ? serialized
          : JSON.stringify({
              protocol: "perpetua-hedera",
              type: eventType,
              timestamp: envelope.timestamp,
              claim_id: payload.claim_id ?? null,
              agent_id: payload.agent_id ?? null,
              action: payload.action ?? payload.verdict ?? null,
              payload_hash: payloadHash,
            });

      const tx = await new TopicMessageSubmitTransaction({
        topicId: this.topicId,
        message: messageStr,
      }).execute(this.getClient());
      const receipt = await tx.getReceipt(this.getClient());
      const seq = receipt.topicSequenceNumber?.toString() ?? null;

      return {
        topicId: this.topicId,
        sequenceNumber: seq,
        consensusTimestamp: new Date().toISOString(),
        payloadHash,
        hashscanUrl: `https://hashscan.io/${this.networkId}/topic/${this.topicId}`,
        mode: "hedera-hcs",
      };
    } catch {
      return {
        topicId: this.topicId || null,
        sequenceNumber: null,
        consensusTimestamp: null,
        payloadHash,
        hashscanUrl: this.topicId
          ? `https://hashscan.io/${this.networkId}/topic/${this.topicId}`
          : null,
        mode: "local-hash",
      };
    }
  }

  close(): void {
    if (this.client) {
      this.client.close();
      this.client = null;
    }
  }
}
