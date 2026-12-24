import { AppError } from "../../lib/errors";
import { UserRepository } from "./user.repository";
import type { UpdateProfileInput, UserProfile } from "./user.types";

export class UserService {
  constructor(private readonly repo = new UserRepository()) {}

  async getMe(userId: string): Promise<UserProfile> {
    const user = await this.repo.findById(userId);
    if (!user) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found");
    }
    return user;
  }

  async updateMe(userId: string, input: UpdateProfileInput): Promise<UserProfile> {
    const updated = await this.repo.updateName(userId, input.name);
    if (!updated) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found");
    }
    return updated;
  }

  async getById(id: string): Promise<UserProfile> {
    const user = await this.repo.findById(id);
    if (!user) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found");
    }
    return user;
  }
}