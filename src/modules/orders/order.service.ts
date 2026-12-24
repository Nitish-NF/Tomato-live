import { AppError } from "../../lib/errors";
import { OrderRepository } from "./order.repository";
import { assertValidOrderTransition } from "./order.state-machine";
import type { CreateOrderInput, OrderRecord, TransitionOrderInput } from "./order.types";

export class OrderService {
  constructor(private readonly repo = new OrderRepository()) {}

  async create(input: CreateOrderInput): Promise<OrderRecord> {
    const restaurant = await this.repo.findRestaurantForOrder(input.restaurantId);
    if (!restaurant) {
      throw new AppError(404, "RESTAURANT_NOT_FOUND", "Restaurant not found");
    }
    if (!restaurant.isOpen) {
      throw new AppError(409, "RESTAURANT_CLOSED", "Restaurant is currently closed");
    }

    const pickupLat = restaurant.lat;
    const pickupLng = restaurant.lng;

    return this.repo.createOrderWithPaymentAndOutbox(input, pickupLat, pickupLng);
  }

  async getById(id: string, actorId: string, actorRole: string, actorRiderId?: string) {
    const order = await this.repo.findById(id);
    if (!order) {
      throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    }

    if (actorRole === "admin") {
      return order;
    }
    if (actorRole === "customer" && order.customerId === actorId) {
      return order;
    }
    if (actorRole === "restaurant") {
      const restaurant = await this.repo.findRestaurantForOrder(order.restaurantId);
      if (restaurant?.ownerId === actorId) {
        return order;
      }
    }
    if (actorRole === "rider" && actorRiderId) {
      const assignment = await this.repo.findAssignmentByOrderId(order.id);
      if (assignment?.riderId === actorRiderId) {
        return order;
      }
    }

    throw new AppError(403, "FORBIDDEN", "Not authorized to view this order");
  }

  async list(actorId: string, actorRole: string) {
    if (actorRole === "restaurant") {
      return this.repo.listByRestaurantOwner(actorId);
    }
    if (actorRole === "admin") {
      return this.repo.listAll();
    }
    return this.repo.listByCustomer(actorId);
  }

  async transition(input: TransitionOrderInput): Promise<OrderRecord> {
    const order = await this.repo.findById(input.orderId);
    if (!order) {
      throw new AppError(404, "ORDER_NOT_FOUND", "Order not found");
    }

    if (input.actorRole === "customer") {
      if (order.customerId !== input.actorId || input.nextStatus !== "CANCELLED") {
        throw new AppError(403, "FORBIDDEN", "Customers can only cancel their own orders");
      }
      if (order.status !== "PLACED") {
        throw new AppError(409, "CANCEL_NOT_ALLOWED", "Order can no longer be cancelled");
      }
    } else if (input.actorRole === "restaurant") {
      const restaurant = await this.repo.findRestaurantForOrder(order.restaurantId);
      if (!restaurant || restaurant.ownerId !== input.actorId) {
        throw new AppError(403, "FORBIDDEN", "Not the owner of this restaurant");
      }
      if (!["ACCEPTED", "READY", "CANCELLED"].includes(input.nextStatus)) {
        throw new AppError(403, "FORBIDDEN", "Restaurants cannot set pickup or delivery states");
      }
    } else if (input.actorRole === "rider") {
      const assignment = await this.repo.findAssignmentByOrderId(order.id);
      if (!assignment || assignment.riderId !== input.actorRiderId) {
        throw new AppError(403, "FORBIDDEN", "Order is not assigned to this rider");
      }
      if (!["PICKED_UP", "DELIVERED"].includes(input.nextStatus)) {
        throw new AppError(403, "FORBIDDEN", "Riders can only mark PICKED_UP or DELIVERED");
      }
    } else if (input.actorRole !== "admin") {
      throw new AppError(403, "FORBIDDEN", "Insufficient permissions");
    }

    assertValidOrderTransition(order.status, input.nextStatus);

    if (input.nextStatus === "ACCEPTED") {
      const payment = await this.repo.findPaymentByOrderId(order.id);
      if (!payment || payment.status !== "SUCCEEDED") {
        throw new AppError(
          409,
          "PAYMENT_REQUIRED",
          "Order cannot be accepted before payment succeeds"
        );
      }
    }

    return this.repo.updateStatusWithOutbox(
      order.id,
      order.status,
      input.nextStatus,
      input.delayReason
    );
  }
}