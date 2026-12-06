"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import Sidebar from "./Sidebar";
import Canvas from "./Canvas";
import { ConfirmProvider } from "./ConfirmDialog";

interface UserProfile {
  id: string;
  email: string;
  selectedTheme: string;
  theme?: string;
}

interface Category {
  id: string;
  name: string;
  order: number;
  parentId?: string | null;
}

interface Card {
  id: string;
  type: string;
  title: string | null;
  content: string;
  metadata: any;
  order: number;
  categoryId: string | null;
}

interface DashboardClientProps {
  user: UserProfile;
  initialCategories: Category[];
  initialCards: Card[];
}

export default function DashboardClient({
  user,
  initialCategories,
  initialCards,
}: DashboardClientProps) {
  const [categories, setCategories] = useState<Category[]>(initialCategories);
  const [cards, setCards] = useState<Card[]>(initialCards);
  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(null);
  const [activeSubcategoryId, setActiveSubcategoryId] = useState<string | null>(null);
  const [theme, setTheme] = useState(user.theme || user.selectedTheme);

  const handleSelectCategory = (id: string | null) => {
    setActiveCategoryId(id);
    setActiveSubcategoryId(null);
  };

  // Server actions no longer revalidate the page, so client state is the
  // source of truth after the initial render (no server→client resync that
  // could overwrite in-flight optimistic edits).

  const handleCategoriesDeleted = useCallback((ids: string[]) => {
    const removed = new Set(ids);
    setCategories((prev) => prev.filter((c) => !removed.has(c.id)));
    setCards((prev) =>
      prev.map((c) => (c.categoryId && removed.has(c.categoryId) ? { ...c, categoryId: null } : c))
    );
    setActiveCategoryId((prev) => (prev && removed.has(prev) ? null : prev));
    setActiveSubcategoryId((prev) => (prev && removed.has(prev) ? null : prev));
  }, []);

  // Dynamically update document element attributes on client side
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    if (theme.startsWith("dark-")) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, [theme]);

  // Native drag-and-drop progress status
  const [uploadProgress, setUploadProgress] = useState<{
    filename: string;
    progress: number;
  } | null>(null);

  // Card counts per category in a single pass.
  const cardCounts = useMemo(() => {
    const counts: Record<string, number> = { all: cards.length };
    for (const cat of categories) counts[cat.id] = 0;
    for (const card of cards) {
      if (card.categoryId && card.categoryId in counts) counts[card.categoryId]++;
    }
    return counts;
  }, [cards, categories]);

  const activeCategory = activeCategoryId
    ? categories.find((c) => c.id === activeCategoryId) || null
    : null;

  return (
    <div className="flex flex-col lg:flex-row min-h-screen lg:h-screen lg:overflow-hidden bg-background text-foreground transition-colors duration-300" data-theme={theme}>
      <ConfirmProvider>
        <Sidebar
          categories={categories}
          activeCategoryId={activeCategoryId}
          activeSubcategoryId={activeSubcategoryId}
          cardCounts={cardCounts}
          onSelectCategory={handleSelectCategory}
          onSelectSubcategory={setActiveSubcategoryId}
          onCategoriesChange={setCategories}
          onCategoriesDeleted={handleCategoriesDeleted}
          uploadProgress={uploadProgress}
          theme={theme}
        />
        <Canvas
          currentTheme={theme}
          user={{ ...user, selectedTheme: theme }}
          onThemeChange={setTheme}
          activeCategory={activeCategory}
          activeSubcategoryId={activeSubcategoryId}
          setActiveSubcategoryId={setActiveSubcategoryId}
          categories={categories}
          onCategoriesChange={setCategories}
          cards={cards}
          onCardsChange={setCards}
          onUploadStart={(filename) => setUploadProgress({ filename, progress: 0 })}
          onUploadProgress={(progress) =>
            setUploadProgress((prev) => (prev ? { ...prev, progress } : null))
          }
          onUploadEnd={() => setUploadProgress(null)}
        />
      </ConfirmProvider>
    </div>
  );
}
