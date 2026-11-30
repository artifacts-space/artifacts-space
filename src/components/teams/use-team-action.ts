import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import type { ActionResult } from "@/lib/artifact-types";

/** What a successful action says: fixed words, or words from its result, as a warning when something still needs a hand. */
export type TeamActionNote<T> = string | ((data: T) => { text: string; warning: boolean });

function showNote<T>(note: TeamActionNote<T>, data: T) {
  const { text, warning } = typeof note === "string" ? { text: note, warning: false } : note(data);
  if (warning) toast.warning(text);
  else toast.success(text);
}

/**
 * Runs a team server action with one pending key at a time, shows the result
 * as a toast, and refreshes the page's server data on success.
 */
export function useTeamAction() {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);

  async function run<T>(key: string, action: () => Promise<ActionResult<T>>, success: TeamActionNote<T>) {
    setPending(key);
    try {
      const result = await action();
      if (!result.success) {
        toast.error(result.error);
        return false;
      }
      showNote(success, result.data);
      router.refresh();
      return true;
    } catch {
      toast.error("Something went wrong. Check your connection and try again.");
      return false;
    } finally {
      setPending(null);
    }
  }

  return { pending, run };
}
