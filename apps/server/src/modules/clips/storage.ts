import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

export interface ClipStorage {
  appendChunk(uploadKey: string, chunk: Buffer): Promise<number>;
  finalizeUpload(uploadKey: string, finalKey: string, mimeType: string): Promise<{ sizeBytes: number }>;
  openReadStream(storageKey: string): Promise<{ stream: Readable; sizeBytes?: number }>;
  deleteClip(storageKey: string): Promise<void>;
}

export class LocalClipStorage implements ClipStorage {
  private readonly baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = path.resolve(baseDir);
  }

  private resolveSafe(key: string): string {
    const cleaned = key.replace(/[^a-zA-Z0-9._/-]/g, "_");
    const target = path.resolve(this.baseDir, cleaned);
    if (!target.startsWith(this.baseDir)) {
      throw new Error("Invalid storage key");
    }
    return target;
  }

  async appendChunk(uploadKey: string, chunk: Buffer): Promise<number> {
    const target = this.resolveSafe(`tmp/${uploadKey}.part`);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.appendFile(target, chunk);
    const stat = await fsp.stat(target);
    return stat.size;
  }

  async finalizeUpload(uploadKey: string, finalKey: string): Promise<{ sizeBytes: number }> {
    const tmpPath = this.resolveSafe(`tmp/${uploadKey}.part`);
    const finalPath = this.resolveSafe(finalKey);
    await fsp.mkdir(path.dirname(finalPath), { recursive: true });
    await fsp.rename(tmpPath, finalPath);
    const stat = await fsp.stat(finalPath);
    return { sizeBytes: stat.size };
  }

  async openReadStream(storageKey: string): Promise<{ stream: Readable; sizeBytes?: number }> {
    const finalPath = this.resolveSafe(storageKey);
    const stat = await fsp.stat(finalPath);
    return { stream: fs.createReadStream(finalPath), sizeBytes: stat.size };
  }

  async deleteClip(storageKey: string): Promise<void> {
    const finalPath = this.resolveSafe(storageKey);
    await fsp.rm(finalPath, { force: true });
  }
}

export class S3ClipStorage implements ClipStorage {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly localStaging: LocalClipStorage;

  constructor(config: {
    endpoint?: string;
    region: string;
    bucket: string;
    accessKeyId?: string;
    secretAccessKey?: string;
    stagingDir: string;
  }) {
    this.bucket = config.bucket;
    this.localStaging = new LocalClipStorage(config.stagingDir);
    this.client = new S3Client({
      region: config.region,
      endpoint: config.endpoint || undefined,
      forcePathStyle: Boolean(config.endpoint),
      credentials:
        config.accessKeyId && config.secretAccessKey
          ? {
              accessKeyId: config.accessKeyId,
              secretAccessKey: config.secretAccessKey,
            }
          : undefined,
    });
  }

  async appendChunk(uploadKey: string, chunk: Buffer): Promise<number> {
    return this.localStaging.appendChunk(uploadKey, chunk);
  }

  async finalizeUpload(uploadKey: string, finalKey: string, mimeType: string): Promise<{ sizeBytes: number }> {
    const staged = await this.localStaging.finalizeUpload(uploadKey, `staged/${finalKey}`);
    const { stream } = await this.localStaging.openReadStream(`staged/${finalKey}`);
    const chunks: Buffer[] = [];
    for await (const part of stream) {
      chunks.push(Buffer.isBuffer(part) ? part : Buffer.from(part));
    }
    const body = Buffer.concat(chunks);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: finalKey,
        Body: body,
        ContentType: mimeType,
      })
    );
    await this.localStaging.deleteClip(`staged/${finalKey}`);
    return staged;
  }

  async openReadStream(storageKey: string): Promise<{ stream: Readable; sizeBytes?: number }> {
    const res = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: storageKey,
      })
    );
    if (!res.Body) {
      throw new Error("Clip object body missing");
    }
    return {
      stream: res.Body as Readable,
      sizeBytes: res.ContentLength,
    };
  }

  async deleteClip(_storageKey: string): Promise<void> {
    // Phase 3 retention worker adds S3 DeleteObjectCommand batch deletion.
  }
}
