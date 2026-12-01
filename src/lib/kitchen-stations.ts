import type { KitchenStation } from "@/lib/types";

/**
 * Kitchen sections a menu item is prepared in (printed on kitchen tickets). The stored codes
 * date from the first restaurant this was built for and are kept for existing data; the
 * labels are neutral so they fit any restaurant.
 */
export const KITCHEN_STATION_LABELS: Record<KitchenStation, string> = {
  KARAHI_HANDI: "Main kitchen",
  BBQ_GRILL: "Grill & BBQ",
  TANDOOR: "Tandoor & bakery",
  RICE_PULAO: "Rice & biryani",
  SWEET_RETAIL: "Desserts & counter",
  BEVERAGES: "Drinks",
};

export const KITCHEN_STATION_OPTIONS = (Object.keys(KITCHEN_STATION_LABELS) as KitchenStation[]).map(
  (value) => ({ value, label: KITCHEN_STATION_LABELS[value] })
);

export function kitchenStationLabel(station: string | undefined): string {
  return (station && KITCHEN_STATION_LABELS[station as KitchenStation]) || "Main kitchen";
}
