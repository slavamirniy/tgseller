export interface ApiResponse<T = unknown> {
  success: boolean;
  message: string;
  data?: T;
}

export enum TokenStatus {
  ACTIVE = 1,
  DISABLED = 2,
}

export interface ApiToken {
  id: number;
  user_id: number;
  key: string;
  status: TokenStatus;
  name: string;
  created_time: number;
  accessed_time: number;
  expired_time: number;
  remain_quota: number;
  unlimited_quota: boolean;
  model_limits_enabled: boolean;
  model_limits: string;
  allow_ips: string;
  used_quota: number;
  group: string;
  cross_group_retry: boolean;
  DeletedAt: string | null;
}

export interface KeyData {
  key: string;
}

export interface PaginatedTokens {
  page: number;
  page_size: number;
  total: number;
  items: ApiToken[];
}

export interface UserData {
  id: number;
  username: string;
  display_name: string;
  email: string;
  group: string;
  quota: number;
  used_quota: number;
  request_count: number;
  role: number;
  status: number;
}

export interface CreateTokenPayload {
  name: string;
  remain_quota: number;
  expired_time: number;
  unlimited_quota: boolean;
  model_limits_enabled: boolean;
  model_limits: string;
  cross_group_retry: boolean;
  group: string;
  allow_ips: string;
}

export interface UpdateTokenPayload {
  id: number;
  remain_quota: number;
  expired_time: number;
  unlimited_quota: boolean;
  model_limits_enabled: boolean;
  model_limits: string;
  cross_group_retry: boolean;
  name: string;
  group: string;
  allow_ips: string;
}
