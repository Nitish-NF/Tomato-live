import type { UserRole } from "../../types/common.types";

export interface UserProfile {
  id: string;
  email: string;
  role: UserRole;
  name: string | null;
  createdAt: Date;
}

export interface UpdateProfileInput {
  name: string;
}