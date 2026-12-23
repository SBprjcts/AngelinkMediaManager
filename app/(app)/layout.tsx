import { redirect } from "next/navigation";
import { readSession } from "@/lib/session";
import Shell from "@/components/Shell";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await readSession();
  if (!s) redirect("/login");
  return <Shell user={{ name: s.name, email: s.email, picture: s.picture }}>{children}</Shell>;
}
