import type { Metadata } from "next";
import { PlatformAdminApp } from "@/components/platform/PlatformAdminApp";

export const metadata: Metadata = {
  title: "StackLyra Platform Console",
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

export default function PlatformAdminPage() {
  return <PlatformAdminApp />;
}
