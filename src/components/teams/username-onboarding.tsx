"use client";

import { IconLoader2 } from "@tabler/icons-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { chooseUsernameAction } from "@/app/(workspace)/onboarding-actions";
import { AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cleanHandleInput, validateHandle } from "@/lib/handles";
import { PERSON_NAME_MAX_LENGTH, personNameSchema } from "@/lib/person-name-rules";

/**
 * One step on first visit: your name, and a username to keep or change.
 * `nameSuggestion` is the name the sign-in provider gave (Google, GitHub),
 * or "" for an emailed link, which carries none; we never guess one from the
 * address, because a wrong guess saved with one press of Continue stays.
 */
export function UsernameOnboarding({ suggestion, nameSuggestion }: { suggestion: string; nameSuggestion: string }) {
  const router = useRouter();
  const [name, setName] = useState(nameSuggestion);
  const [username, setUsername] = useState(suggestion);
  const [error, setError] = useState("");
  const [errorField, setErrorField] = useState<"name" | "username">("username");
  const [pending, setPending] = useState(false);

  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsedName = personNameSchema.safeParse(name);
    if (!parsedName.success) {
      setErrorField("name");
      setError(parsedName.error.issues[0]?.message ?? "Enter your name.");
      return;
    }
    const cleaned = cleanHandleInput(username);
    const problem = validateHandle(cleaned);
    if (problem) {
      setErrorField("username");
      setError(problem);
      return;
    }
    setPending(true);
    setError("");
    try {
      const result = await chooseUsernameAction(cleaned, parsedName.data);
      if (!result.success) {
        setErrorField("username");
        setError(result.error);
        return;
      }
      router.refresh();
    } catch {
      setError("Something went wrong. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthShell>
      <div className="w-full max-w-[360px]">
        <h1 className="text-2xl font-medium tracking-[-0.015em]">Choose your username</h1>
        <p className="mt-2 text-md leading-6 text-muted-foreground">
          Teammates see your name. People and agents use your username to find you in teams. It is also the name of your personal team. You choose it once.
        </p>
        <form onSubmit={(event) => void submit(event)} noValidate className="mt-8 space-y-4">
          <div className="space-y-2">
            <Label htmlFor="name">Your name</Label>
            <Input
              id="name"
              name="name"
              autoComplete="name"
              autoFocus={nameSuggestion === ""}
              maxLength={PERSON_NAME_MAX_LENGTH * 2}
              value={name}
              onChange={(event) => { setName(event.target.value); setError(""); }}
              aria-invalid={error && errorField === "name" ? true : undefined}
              className="h-10"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="username">Username</Label>
            <Input
              id="username"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={username}
              onChange={(event) => { setUsername(event.target.value); setError(""); }}
              aria-invalid={error && errorField === "username" ? true : undefined}
              aria-describedby="username-help"
              className="h-10 font-mono"
            />
            <p id="username-help" className="text-sm leading-5 text-muted-foreground">Lowercase letters, numbers, and hyphens.</p>
          </div>
          {error ? (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm leading-5 text-destructive">{error}</p>
          ) : null}
          <Button type="submit" disabled={pending} className="h-10 w-full text-sm">
            {pending ? <IconLoader2 className="animate-spin" /> : null}
            Continue
          </Button>
        </form>
      </div>
    </AuthShell>
  );
}
