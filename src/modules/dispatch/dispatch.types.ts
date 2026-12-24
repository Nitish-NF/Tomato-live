export interface OfferRecord {
  id: string;
  orderId: string;
  riderId: string;
  status: string;
  expiresAt: Date;
  createdAt: Date;
}

export interface AssignmentRecord {
  id: string;
  orderId: string;
  riderId: string;
  assignedAt: Date;
  deliveredAt: Date | null;
}

export interface DispatchResult {
  orderId: string;
  offersCreated: number;
  candidateRiderIds: string[];
  expiresAt: Date;
}