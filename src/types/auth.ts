import type { InitialRatingOption, MistakeEntry, PlayerProfile } from './profile';

export interface AuthUser {
  id: string;
  nickname: string;
  createdAt: number;
}

export interface AuthState {
  status: 'loading' | 'guest' | 'authenticated';
  user: AuthUser | null;
}

export interface SeenDelta {
  puzzleId: string;
  status: 'solved' | 'failed';
  updatedAt: number;
}

export interface GuestMigrationBundle {
  profile: PlayerProfile;
  seen: SeenDelta[];
  mistakes: MistakeEntry[];
}

export interface RegisterRequest {
  nickname: string;
  password: string;
  initialRating?: InitialRatingOption;
  rememberMe?: boolean;
  guestData?: GuestMigrationBundle;
}

export interface LoginRequest {
  nickname: string;
  password: string;
  rememberMe?: boolean;
}

export interface AuthResponse {
  user: AuthUser;
  profile: PlayerProfile;
  seen?: SeenDelta[];
  mistakes?: MistakeEntry[];
  serverTime: number;
}

export interface SyncPushPayload {
  profile: PlayerProfile;
  seen: SeenDelta[];
  mistakes: MistakeEntry[];
  clientSyncAt: number;
  since?: number;
}

export interface SyncPullResponse {
  profile: PlayerProfile;
  seen: SeenDelta[];
  mistakes: MistakeEntry[];
  serverTime: number;
}

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';
