import type { DemoInfo } from "@pinmeld/api";
import { FlaskConical } from "lucide-react";

/** On a demo server: what the demo allows, and when everything is wiped and the samples put back. */
export function DemoBanner({ demo }: { demo: DemoInfo | null | undefined }) {
  if (!demo) return null;
  const resets = new Date(demo.nextResetAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const practice = demo.practicePages[0];
  return (
    <div role="status" className="border-b border-violet-500/40 bg-violet-500/10 text-sm">
      <div className="mx-auto flex max-w-6xl items-start gap-3 px-5 py-2">
        <FlaskConical className="mt-0.5 size-4 shrink-0 text-violet-600" />
        <p className="flex-1">
          <span className="font-medium">This is the Pinmeld demo.</span> Everyone shares it, and it's reset every day at{" "}
          {resets}.
          {demo.limited && (
            <>
              {" "}
              You can add {demo.commentsPerDay} comments, {demo.repliesPerDay} replies and {demo.docsPerDay} docs a day.
              Comments go on the{" "}
              {practice ? (
                <a
                  href={practice}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium underline underline-offset-2"
                >
                  practice page
                </a>
              ) : (
                "practice page"
              )}
              , and pictures, drawing, links to other websites and some words are turned off. Everyone here appears as a
              guest.
            </>
          )}
        </p>
      </div>
    </div>
  );
}
