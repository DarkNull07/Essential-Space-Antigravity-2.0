import { getCurrentUser, getCategories, getCards } from "@/lib/queries";
import { redirect } from "next/navigation";
import DashboardClient from "@/components/DashboardClient";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  // Cards come back already shaped for the client: API keys masked and
  // image/file bytes replaced by lazy URLs (see toClientCard in lib/queries).
  const [categories, cards] = await Promise.all([
    getCategories(user.id),
    getCards(user.id),
  ]);

  return (
    <DashboardClient
      user={{ id: user.id, email: user.email, selectedTheme: user.selectedTheme, theme: user.theme }}
      initialCategories={categories}
      initialCards={cards}
    />
  );
}
