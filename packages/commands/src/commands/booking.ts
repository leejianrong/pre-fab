import type { Command } from "../registry.js";
import type { Booking, ListBookingsQuery, ListBookingsResult } from "@prefab/api-client";

export const bookingList: Command<{ siteId: string } & ListBookingsQuery, ListBookingsResult> = {
  name: "booking.list",
  description: "List a site's bookings, paginated (Slice 9)",
  run: (ctx, args) => {
    const { siteId, ...query } = args;
    return ctx.api.listBookings(siteId, query);
  },
};

export const bookingGet: Command<{ siteId: string; bookingId: string }, Booking> = {
  name: "booking.get",
  description: "Export one booking record as JSON — PDPA/GDPR per-record export",
  run: (ctx, args) => ctx.api.getBooking(args.siteId, args.bookingId),
};

export const bookingDelete: Command<{ siteId: string; bookingId: string }, { removed: true }> = {
  name: "booking.delete",
  mutation: "booking.delete",
  description: "Delete one canceled booking record — PDPA/GDPR per-record deletion (cancel it first)",
  run: (ctx, args) => ctx.api.deleteBooking(args.siteId, args.bookingId),
};

export const bookingCancel: Command<{ siteId: string; bookingId: string }, Booking> = {
  name: "booking.cancel",
  mutation: "booking.cancel",
  description: "Cancel a booking as the site owner — releases the slot and best-effort updates the visitor's calendar invite",
  run: (ctx, args) => ctx.api.cancelBooking(args.siteId, args.bookingId),
};
