import { notFound } from "next/navigation";
import { PageHead } from "@/components/hh/ui";
import TrackPanel from "../TrackPanel";
import { TRACK_FIXTURE } from "../track-fixture";

export default function LivePreview() {
  if (process.env.NODE_ENV !== "development") notFound();

  return (
    <main className="mx-auto flex w-full min-w-0 max-w-7xl flex-col gap-6 px-4 py-8 text-hh-ink sm:px-6 lg:px-8">
      <PageHead title="Contests" sub="Live CFP preview · Sample data" />
      <TrackPanel track={TRACK_FIXTURE} />
    </main>
  );
}
