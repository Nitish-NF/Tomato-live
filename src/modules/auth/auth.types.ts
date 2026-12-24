import type { UserRole } from "../../types/common.types";

export interface RegisterInput {
  email: string;
  password: string;
  role: UserRole;
  name?: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface AuthTokenResponse {
  accessToken: string;
  user: {
    id: string;
    email: string;
    role: UserRole;
    name: string | null;
  };
}