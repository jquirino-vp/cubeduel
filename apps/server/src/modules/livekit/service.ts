import { AccessToken } from "livekit-server-sdk";

export interface LiveKitTokenResult {
  url: string;
  roomName: string;
  token: string;
}

export interface LiveKitService {
  createMatchToken(input: {
    matchId: string;
    userId: string;
    username: string;
  }): Promise<LiveKitTokenResult>;
  createSideCamToken(input: {
    matchId: string;
    userId: string;
    username: string;
  }): Promise<LiveKitTokenResult>;
}

export class LiveKitTokenService implements LiveKitService {
  constructor(
    private readonly url: string,
    private readonly apiKey: string,
    private readonly apiSecret: string
  ) {}

  async createMatchToken(input: {
    matchId: string;
    userId: string;
    username: string;
  }): Promise<LiveKitTokenResult> {
    const roomName = `cubeduel_${input.matchId}`;
    const at = new AccessToken(this.apiKey, this.apiSecret, {
      identity: input.userId,
      name: input.username,
      ttl: "2h",
    });
    at.addGrant({
      room: roomName,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
    });
    const token = await at.toJwt();
    return { url: this.url, roomName, token };
  }

  async createSideCamToken(input: {
    matchId: string;
    userId: string;
    username: string;
  }): Promise<LiveKitTokenResult> {
    const roomName = `cubeduel_${input.matchId}`;
    const at = new AccessToken(this.apiKey, this.apiSecret, {
      identity: `sidecam_${input.userId}`,
      name: `${input.username} (Side Cam)`,
      ttl: "1h",
    });
    at.addGrant({
      room: roomName,
      roomJoin: true,
      canPublish: true,
      canSubscribe: false,
      canPublishData: false,
    });
    const token = await at.toJwt();
    return { url: this.url, roomName, token };
  }
}

export class MockLiveKitService implements LiveKitService {
  async createMatchToken(input: {
    matchId: string;
    userId: string;
    username: string;
  }): Promise<LiveKitTokenResult> {
    return {
      url: "ws://localhost:7880",
      roomName: `cubeduel_${input.matchId}`,
      token: `mock_lk_${input.matchId}_${input.userId}`,
    };
  }

  async createSideCamToken(input: {
    matchId: string;
    userId: string;
    username: string;
  }): Promise<LiveKitTokenResult> {
    return {
      url: "ws://localhost:7880",
      roomName: `cubeduel_${input.matchId}`,
      token: `mock_lk_sidecam_${input.matchId}_${input.userId}`,
    };
  }
}
