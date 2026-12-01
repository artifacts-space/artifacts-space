"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type { ActionResult } from "@/lib/artifact-types";
import { cleanHandleInput } from "@/lib/handles";
import { personNameSchema } from "@/lib/person-name-rules";
import { getSession } from "@/lib/session";
import { changeUsername } from "@/lib/teams/setup";

const usernameSchema = z.string().max(100);

/**
 * The first step in the workspace: keeps or changes the viewer's username
 * once (it is also their personal team's URL) and saves their name beside
 * it. Both are checked here, and saved in one statement.
 */
export async function chooseUsernameAction(username: string, name: string): Promise<ActionResult<{ username: string; name: string }>> {
  const session = await getSession();
  if (!session) redirect("/sign-in");
  const parsedName = personNameSchema.safeParse(name);
  if (!parsedName.success) return { success: false, error: parsedName.error.issues[0]?.message ?? "Enter your name." };
  const parsedUsername = usernameSchema.safeParse(username);
  if (!parsedUsername.success) return { success: false, error: "Use 2 to 39 characters for your username." };
  try {
    const result = await changeUsername(session.user.id, cleanHandleInput(parsedUsername.data), parsedName.data);
    if (!result.ok) return { success: false, error: result.error };
    revalidatePath("/", "layout");
    return { success: true, data: { username: result.username, name: parsedName.data } };
  } catch {
    return { success: false, error: "Your details could not be saved. Please try again." };
  }
}
