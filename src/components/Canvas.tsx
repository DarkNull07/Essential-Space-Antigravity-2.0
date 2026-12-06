"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { analytics } from "@/lib/analytics";
import {
  DndContext,
  rectIntersection,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
  DragStartEvent,
  DragOverlay,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";
import { Plus, Link2, Type, FileText, ArrowRight, Loader2, User, LogOut, Palette, Sun, Moon, Download, Upload, Pencil, CheckSquare, Key, Search, X } from "lucide-react";
import { restrictToWindowEdges } from "@dnd-kit/modifiers";
import Card from "./Card";
import { createCard, updateCardsOrder, updateUserTheme, deleteUserAccount, renameCategory, getLiveStorageMetrics, createCategory, importUserData, exportUserData } from "@/app/actions";
import { unwrap } from "@/lib/action-result";
import { dataUrlToBlob, prepareUpload, uploadToStorage } from "@/lib/upload";
import { ExportError, inlineCardFiles, isExportableBlob } from "@/lib/export-files";
import { STORAGE_QUOTA_MB } from "@/lib/limits";
import { createClient } from "@/lib/supabase/client";
import { useConfirm } from "./ConfirmDialog";
import { sanitizeTitle } from "@/lib/utils";

/**
 * Custom sorting strategy for the masonry CSS grid.
 *
 * rectSortingStrategy emits scaleX/scaleY = newRect.size / oldRect.size for
 * every displaced item. In a uniform grid those ratios are always 1.0 (no
 * visible effect). In a masonry grid each card has a different height stored
 * as `gridRowEnd: span N`, so the ratios diverge and physically stretch/shrink
 * the cards during drag — that is the distortion bug.
 *
 * This strategy keeps the same x/y translation that rectSortingStrategy would
 * produce (computed identically via arrayMove on the rects array), but always
 * sets scaleX = 1 and scaleY = 1 so cards never change size during drag.
 */
function masonrySortingStrategy({
  rects,
  activeIndex,
  overIndex,
  index,
}: {
  rects: Array<{ left: number; top: number; width: number; height: number }>;
  activeIndex: number;
  overIndex: number;
  index: number;
}): { x: number; y: number; scaleX: number; scaleY: number } | null {
  const newRects = arrayMove(rects, overIndex, activeIndex);
  const oldRect = rects[index];
  const newRect = newRects[index];

  if (!newRect || !oldRect) return null;

  return {
    x: newRect.left - oldRect.left,
    y: newRect.top - oldRect.top,
    scaleX: 1,   // never scale — cards keep their own dimensions
    scaleY: 1,
  };
}

interface Category {
  id: string;
  name: string;
  order: number;
  parentId?: string | null;
}

interface CardType {
  id: string;
  type: string;
  title: string | null;
  content: string;
  metadata: any;
  order: number;
  categoryId: string | null;
}



interface CanvasProps {
  user: {
    id: string;
    email: string;
    selectedTheme: string;
  };
  currentTheme: string;
  onThemeChange: (theme: string) => void;
  activeCategory: Category | null;
  activeSubcategoryId: string | null;
  setActiveSubcategoryId: (id: string | null) => void;
  categories: Category[];
  onCategoriesChange: (categories: Category[]) => void;
  cards: CardType[];
  onCardsChange: React.Dispatch<React.SetStateAction<CardType[]>>;
  onUploadStart: (filename: string) => void;
  onUploadProgress: (progress: number) => void;
  onUploadEnd: () => void;
}

export default function Canvas({
  user,
  currentTheme,
  onThemeChange,
  activeCategory,
  activeSubcategoryId,
  setActiveSubcategoryId,
  categories,
  onCategoriesChange,
  cards,
  onCardsChange,
  onUploadStart,
  onUploadProgress,
  onUploadEnd,
}: CanvasProps) {
  const [mounted, setMounted] = useState(false);
  const [isDragActive, setIsDragActive] = useState(false);
  const supabase = createClient();
  const [showThemeMenu, setShowThemeMenu] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  // null = idle; total 0 = fetching the workspace; otherwise files downloaded so far.
  const [exportStatus, setExportStatus] = useState<{ done: number; total: number } | null>(null);
  const confirm = useConfirm();
  const shouldReduceMotion = useReducedMotion();

  const filteredCards = cards
    .filter((c) => {
      const targetId = activeSubcategoryId ?? activeCategory?.id;
      return targetId ? c.categoryId === targetId : true;
    })
    .sort((a, b) => a.order - b.order);

  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isSearching = normalizedQuery.length > 0;

  // Search runs over the current view only. Image/file content is a data URL,
  // so those cards match on title (filename) alone.
  const visibleCards = isSearching
    ? filteredCards.filter((c) => {
        const haystack = [
          c.title,
          c.type === "IMAGE" || c.type === "FILE" ? null : c.content,
          c.metadata?.domain,
          ...(Array.isArray(c.metadata?.items) ? c.metadata.items.map((i: { text?: string }) => i.text) : []),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return haystack.includes(normalizedQuery);
      })
    : filteredCards;

  // "/" focuses search from anywhere outside a text field; Escape clears it.
  useEffect(() => {
    const handleSlash = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", handleSlash);
    return () => window.removeEventListener("keydown", handleSlash);
  }, []);

  const [activeId, setActiveId] = useState<string | null>(null);

  const [liveStorageMB, setLiveStorageMB] = useState<number | null>(null);

  useEffect(() => {
    if (showProfileMenu) {
      getLiveStorageMetrics()
        .then((mb) => {
          setLiveStorageMB(mb);
        })
        .catch((err) => {
          console.error("Error fetching live storage metrics:", err);
          setLiveStorageMB(null);
        });
    }
  }, [showProfileMenu]);

  const realMB = liveStorageMB ?? 0;
  const maxStorageMB = STORAGE_QUOTA_MB;
  const storagePercentage = Math.min(100, Math.round((realMB / maxStorageMB) * 100));

  const [isRenameModalOpen, setIsRenameModalOpen] = useState(false);
  const [renameName, setRenameName] = useState("");
  const [renaming, setRenaming] = useState(false);

  const [newSubName, setNewSubName] = useState("");
  const [creatingSub, setCreatingSub] = useState(false);
  const [showAddSub, setShowAddSub] = useState(false);

  useEffect(() => {
    setNewSubName("");
    setShowAddSub(false);
    setCreatingSub(false);
  }, [activeCategory?.id]);

  useEffect(() => {
    setSearchQuery("");
  }, [activeCategory?.id, activeSubcategoryId]);

  const handleRenameCategorySubmit = async (e?: React.FormEvent | Event) => {
    if (e) e.preventDefault();
    if (!activeCategory || renaming) return;
    const trimmed = renameName.trim();
    if (!trimmed) return;

    // Optimistically update the category name in the parent state before awaiting
    const prevCategories = categories;
    const targetId = activeSubcategoryId ?? activeCategory.id;
    setRenaming(true);
    onCategoriesChange(categories.map((c) => (c.id === targetId ? { ...c, name: trimmed } : c)));
    setIsRenameModalOpen(false);
    try {
      unwrap(await renameCategory(targetId, trimmed));
    } catch (err) {
      console.error("Failed to rename category:", err);
      onCategoriesChange(prevCategories);
      await confirm({ title: "Rename Failed", message: err instanceof Error ? err.message : "Failed to rename category.", confirmLabel: "OK", mode: "alert" });
    } finally {
      setRenaming(false);
    }
  };

  const handleCreateSubcategorySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubName.trim() || creatingSub || !activeCategory) return;

    setCreatingSub(true);
    try {
      const created = unwrap(await createCategory(newSubName.trim(), activeCategory.id));
      onCategoriesChange([...categories, created]);
      setActiveSubcategoryId(created.id);
      setNewSubName("");
      setShowAddSub(false);
    } catch (err) {
      console.error("Failed to create subcategory:", err);
      await confirm({
        title: "Creation Failed",
        message: err instanceof Error ? err.message : "Failed to create subcategory. Please try again.",
        confirmLabel: "Close",
        mode: "alert",
      });
    } finally {
      setCreatingSub(false);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isRenameModalOpen) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setIsRenameModalOpen(false);
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        handleRenameCategorySubmit(e);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isRenameModalOpen, activeCategory, renameName, renaming]);

  const handleThemeChange = async (themeId: string) => {
    onThemeChange(themeId);
    setShowThemeMenu(false);
    try {
      await updateUserTheme(themeId);
    } catch (err) {
      console.error("Failed to update user theme:", err);
    }
  };

  const handleLogout = async () => {
    analytics.reset(); // detach PostHog session before the auth cookie is cleared
    await supabase.auth.signOut();
    window.location.reload();
  };

  const handleExportData = async () => {
    if (exportStatus) return; // an export is already running
    setExportStatus({ done: 0, total: 0 });
    try {
      // Fetched from the server: the client copy has masked API keys and only
      // URLs for images/files, so exporting it produced unrestorable backups.
      const data = await exportUserData();
      // Image/file cards come back as Storage refs: download each one (with
      // retries) and inline it so the backup works on its own.
      const fileCards = data.cards.filter(isExportableBlob);
      if (fileCards.length > 0) {
        setExportStatus({ done: 0, total: fileCards.length });
        const failures = await inlineCardFiles(fileCards, (done, total) => setExportStatus({ done, total }));
        if (failures.length > 0) {
          // Never silently drop data from a backup: say what is missing and let
          // the user choose between a partial backup and trying again later.
          const shown = failures.slice(0, 5).map((f) => `• "${f.title}": ${f.reason}`).join("\n");
          const more = failures.length > 5 ? `\n…and ${failures.length - 5} more` : "";
          const proceed = await confirm({
            title: "Some files couldn't be included",
            message: `${failures.length} of ${fileCards.length} file(s) could not be downloaded:\n\n${shown}${more}\n\nExport everything else anyway?`,
            confirmLabel: "Export anyway",
            cancelLabel: "Cancel",
          });
          if (!proceed) return;
          const failedIds = new Set(failures.map((f) => f.id));
          data.cards = data.cards.filter((c) => !failedIds.has(c.id));
        }
      }
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `essential_space_backup_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      console.error("Failed to export workspace data:", err);
      await confirm({
        title: "Export Failed",
        message: err instanceof ExportError ? err.message : "Could not export your data. Please try again.",
        confirmLabel: "Close",
        mode: "alert",
      });
    } finally {
      setExportStatus(null);
      setShowProfileMenu(false); // stays open while running so progress is visible
    }
  };

  const handleImportDataClick = () => {
    document.getElementById('import-file-input')?.click();
  };

  const handleImportData = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const reader = new FileReader();
      reader.onload = async (event) => {
        try {
          const payload = JSON.parse(event.target?.result as string);

          const choice = await confirm({
            title: "Import Workspace Data",
            message:
              "Choose how to import your workspace data:\n\n• MERGE: Adds imported categories & cards alongside your existing data.\n• REPLACE EVERYTHING: Permanently deletes all current categories & cards before importing (DESTRUCTIVE!).",
            confirmLabel: "Merge",
            secondaryLabel: "Replace Everything",
            cancelLabel: "Cancel",
          });

          const mode = choice === "confirm" || choice === true ? "merge" : choice === "secondary" ? "replace" : null;
          if (mode) {
            // Upload backup images/files to Storage first so only small refs
            // go through the server action (its body is capped at 4 MB).
            if (Array.isArray(payload?.cards)) {
              const blobCards = payload.cards.filter(
                (c: any) => c && (c.type === "IMAGE" || c.type === "FILE") && typeof c.content === "string" && c.content.startsWith("data:")
              );
              for (let i = 0; i < blobCards.length; i++) {
                const c = blobCards[i];
                try {
                  c.content = await uploadToStorage(user.id, dataUrlToBlob(c.content), c.title || "file");
                } catch (err) {
                  if (err instanceof Error && err.message.startsWith("Storage limit")) throw err;
                  c.content = ""; // counted as skipped by the server
                }
              }
            }
            const result = unwrap(await importUserData(payload, mode));
            setShowProfileMenu(false);
            if (result?.skipped) {
              await confirm({
                title: "Import Complete",
                message: `Imported ${result.cards} cards and ${result.categories} categories. ${result.skipped} item(s) were skipped because they were invalid or could not be restored (e.g. masked API keys from an older backup).`,
                confirmLabel: "OK",
                mode: "alert",
              });
            }
            window.location.reload();
          }
        } catch (err: any) {
          console.error("Failed to import workspace data:", err);
          await confirm({
            title: "Import Failed",
            message: err instanceof Error ? err.message : "Failed to import workspace data.",
            confirmLabel: "Close",
            mode: "alert",
          });
        } finally {
          e.target.value = "";
        }
      };
      reader.readAsText(file);
    } catch (err) {
      console.error("Failed to read import file:", err);
      e.target.value = "";
    }
  };

  const handleDeleteAccount = async () => {
    setShowProfileMenu(false);
    const confirmed = await confirm({
      title: "Delete Account",
      message: "Are you sure you want to permanently delete your account and all associated categories and cards? This action is irreversible.",
      confirmLabel: "Delete Account",
      cancelLabel: "Keep Account",
    });

    if (confirmed) {
      try {
        await deleteUserAccount();
        window.location.reload();
      } catch (err) {
        console.error("Failed to delete account:", err);
        await confirm({ title: "Delete Failed", message: "Failed to delete account. Please try again.", confirmLabel: "OK", mode: "alert" });
      }
    }
  };

  // New card form states
  const [cardType, setCardType] = useState<"TEXT" | "LINK" | "CHECKLIST" | "API_KEY">("TEXT");
  const [content, setContent] = useState("");
  const [title, setTitle] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dragCounter = useRef(0);
  const activeCategoryIdRef = useRef<string | null>(null);

  const themeMenuRef = useRef<HTMLDivElement>(null);
  const themeTriggerRef = useRef<HTMLButtonElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const profileTriggerRef = useRef<HTMLButtonElement>(null);

  // Global click-outside listener with bubbling protection, detached node interception, and portal-safe exception (Phase 6)
  useEffect(() => {
    const handleDocumentClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;

      // 1. Detached Node Interception: if node unmounted during operation, skip click-away check
      if (!document.body.contains(target)) {
        return;
      }

      // 2. Portal-Safe Exception: if target is inside any portal, skip click-away check
      if (target.closest('[data-portal="true"]')) {
        return;
      }

      // 3. Bubbling Protection: check theme trigger before collapsing menu
      if (showThemeMenu && themeMenuRef.current && !themeMenuRef.current.contains(target)) {
        const isThemeTriggerClick = themeTriggerRef.current && themeTriggerRef.current.contains(target);
        if (!isThemeTriggerClick) {
          setShowThemeMenu(false);
        }
      }

      // 4. Bubbling Protection: check profile trigger before collapsing menu
      if (showProfileMenu && profileMenuRef.current && !profileMenuRef.current.contains(target)) {
        const isProfileTriggerClick = profileTriggerRef.current && profileTriggerRef.current.contains(target);
        if (!isProfileTriggerClick) {
          setShowProfileMenu(false);
        }
      }
    };

    document.addEventListener("mousedown", handleDocumentClick);
    return () => {
      document.removeEventListener("mousedown", handleDocumentClick);
    };
  }, [showThemeMenu, showProfileMenu]);

  const activeSubcategoryIdRef = useRef<string | null>(null);
  activeCategoryIdRef.current = activeCategory ? activeCategory.id : null;
  activeSubcategoryIdRef.current = activeSubcategoryId;

  // Auto-expanding textarea handler (Constraint 1)
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`;
    }
  }, [content, cardType]);

  useEffect(() => {
    setMounted(true);
  }, []);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // Shared upload pipeline for drag-and-drop and clipboard paste.
  // Images are compressed client-side first, then the bytes go straight to
  // Supabase Storage and only the reference is sent to the server. Files are
  // saved sequentially so the server assigns `order` correctly.
  const uploadFiles = async (
    files: File[],
    label: string,
    nameFor?: (file: File, index: number) => string,
  ) => {
    if (files.length === 0) return;
    onUploadStart(`${files.length} ${label}`);
    onUploadProgress(5);

    const catId = activeSubcategoryIdRef.current ?? activeCategoryIdRef.current;
    const createdCards: CardType[] = [];
    const failed: string[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        const prepared = await prepareUpload(file, nameFor?.(file, i));
        const ref = await uploadToStorage(user.id, prepared.blob, prepared.name);
        const created = unwrap(
          await createCard({ type: prepared.kind, content: ref, categoryId: catId, title: prepared.name, metadata: prepared.metadata })
        );
        createdCards.push(created);
      } catch (err) {
        console.error(`Failed to upload "${file.name}":`, err);
        failed.push(err instanceof Error ? err.message : file.name);
      }
      onUploadProgress(5 + Math.round(((i + 1) / files.length) * 95));
    }

    if (createdCards.length > 0) {
      onCardsChange((prev) => [...prev, ...createdCards]);
    }
    onUploadEnd();

    if (failed.length > 0) {
      await confirm({
        title: createdCards.length > 0 ? "Some Uploads Failed" : "Upload Failed",
        message: `${createdCards.length} saved, ${failed.length} failed:\n\n${failed.join("\n")}`,
        confirmLabel: "Close",
        mode: "alert",
      });
    }
  };
  // Window listeners are attached once; the ref always points at the latest
  // closure so they see the current category without re-subscribing.
  const uploadFilesRef = useRef(uploadFiles);
  uploadFilesRef.current = uploadFiles;

  // Drag over window listener for native files (Phase 5)
  useEffect(() => {
    const handleDragEnter = (e: DragEvent) => {
      const isFileDrag = e.dataTransfer?.types.includes("Files");
      if (!isFileDrag) return;

      const target = e.target as HTMLElement;
      const isInputOrTextarea = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (isInputOrTextarea) return;

      e.preventDefault();
      dragCounter.current += 1;
      if (dragCounter.current === 1) {
        setIsDragActive(true);
      }
    };

    const handleDragOver = (e: DragEvent) => {
      const isFileDrag = e.dataTransfer?.types.includes("Files");
      if (!isFileDrag) return;

      const target = e.target as HTMLElement;
      const isInputOrTextarea = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (isInputOrTextarea) return;

      e.preventDefault();
    };

    const handleDragLeave = (e: DragEvent) => {
      const isFileDrag = e.dataTransfer?.types.includes("Files");
      if (!isFileDrag) return;

      const target = e.target as HTMLElement;
      const isInputOrTextarea = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (isInputOrTextarea) return;

      e.preventDefault();
      dragCounter.current -= 1;
      if (dragCounter.current <= 0) {
        dragCounter.current = 0;
        setIsDragActive(false);
      }
    };

    const handleDrop = (e: DragEvent) => {
      const target = e.target as HTMLElement;
      const isInputOrTextarea = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (isInputOrTextarea) {
        return;
      }

      e.preventDefault();
      setIsDragActive(false);
      dragCounter.current = 0;

      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;
      uploadFilesRef.current(Array.from(files), "Assets");
    };

    window.addEventListener("dragenter", handleDragEnter);
    window.addEventListener("dragover", handleDragOver);
    window.addEventListener("dragleave", handleDragLeave);
    window.addEventListener("drop", handleDrop);

    return () => {
      window.removeEventListener("dragenter", handleDragEnter);
      window.removeEventListener("dragover", handleDragOver);
      window.removeEventListener("dragleave", handleDragLeave);
      window.removeEventListener("drop", handleDrop);
    };
  }, []);

  // Clipboard Screenshot Paste Handler (Phase 5)
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      // Focus Exclusion check
      const activeEl = document.activeElement;
      if (activeEl && (
        activeEl.tagName === "INPUT" ||
        activeEl.tagName === "TEXTAREA" ||
        activeEl.hasAttribute("contenteditable") ||
        (activeEl as HTMLElement).isContentEditable
      )) {
        return; // standard text copy-pasting functions normally
      }

      const files = e.clipboardData?.files;
      if (!files || files.length === 0) return;

      const fileArray = Array.from(files).filter(file => file.type.startsWith("image/"));
      if (fileArray.length === 0) return;

      e.preventDefault();
      const stamp = new Date().toLocaleTimeString();
      uploadFilesRef.current(fileArray, "Pasted Assets", (_f, i) =>
        `Pasted Image - ${stamp}${fileArray.length > 1 ? ` (${i + 1})` : ""}`
      );
    };

    window.addEventListener("paste", handlePaste);
    return () => {
      window.removeEventListener("paste", handlePaste);
    };
  }, []);

  const handleCreateCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim() || submitting) return;

    setSubmitting(true);
    const catId = activeSubcategoryId ?? activeCategory?.id ?? null;

    try {
      let created;
      const trimmedContent = content.trim();
      // Same URL pattern already used elsewhere (Card.tsx's inline-link detection)
      const isUrlOnly = /^https?:\/\/\S+$/.test(trimmedContent);
      // If a TEXT snippet is *nothing but* a single URL, treat it as if
      // WEB LINK was selected — same title/favicon/channel-name logic applies.
      const effectiveType = (cardType === "TEXT" && isUrlOnly) ? "LINK" : cardType;

      if (effectiveType === "LINK") {
        // Scrape domain and favicon from URL
        let domain = "";
        try {
          domain = new URL(content.trim()).hostname;
        } catch {
          domain = content.trim();
        }
        const faviconUrl = `/api/favicon?domain=${encodeURIComponent(domain)}&sz=64`;
        
        // Pass null for Youtube URLs when user left title blank so server auto-fills channel name
        const isYoutubeUrl = /(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i.test(trimmedContent);
        const effectiveTitle = isYoutubeUrl
          ? (title.trim() || null)
          : sanitizeTitle(title.trim() || null, content.trim());

        created = unwrap(await createCard({
          type: "LINK",
          content: content.trim(),
          categoryId: catId,
          title: effectiveTitle ?? undefined,
          metadata: { domain, favicon: faviconUrl },
        }));
      } else if (cardType === "CHECKLIST") {
        // Parse lines into item objects
        const rawLines = content.split("\n").filter((l) => l.trim().length > 0);
        const checklistItems = rawLines.map((line, idx) => ({
          id: `${Date.now()}-${idx}`,
          text: line.replace(/^-\s*\[[ xX]\]\s*/, "").trim(), // Strip Markdown checkbox syntax if pasted
          checked: /^-\s*\[[xX]\]/.test(line.trim()),
        }));

        created = unwrap(await createCard({
          type: "CHECKLIST",
          content: content.trim(),
          categoryId: catId,
          title: title.trim() || "Checklist",
          metadata: { items: checklistItems },
        }));
      } else if (cardType === "API_KEY") {
        created = unwrap(await createCard({ type: "API_KEY", content: content.trim(), categoryId: catId, title: title.trim() || undefined }));
      } else {
        // Plain text / snippet
        created = unwrap(await createCard({ type: "TEXT", content: content.trim(), categoryId: catId, title: title.trim() || undefined }));
      }

      onCardsChange((prev) => [created, ...prev]);
      setTitle("");
      setContent("");
      analytics.capture("card_created", { type: effectiveType });
    } catch (err: any) {
      console.error("Error creating card:", err);
      await confirm({
        title: "Creation Failed",
        message: err.message || "Failed to create card. Please check your inputs.",
        confirmLabel: "Close",
        mode: "alert",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(String(event.active.id));
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);

    if (!over || active.id === over.id) return;

    // Scope reordering calculations to only cards in the current category/subcategory view
    const targetCatId = activeSubcategoryId ?? activeCategory?.id ?? null;

    const oldIndex = filteredCards.findIndex((c) => String(c.id) === String(active.id));
    const newIndex = filteredCards.findIndex((c) => String(c.id) === String(over.id));

    if (oldIndex === -1 || newIndex === -1) return;

    const reorderedFiltered = arrayMove(filteredCards, oldIndex, newIndex);

    // Re-assign category-scoped order indexes cleanly (0, 1, 2...)
    const updatedFiltered = reorderedFiltered.map((c, i) => ({
      ...c,
      order: i,
    }));

    // Merge reordered category subset back into the global state without corrupting other categories
    onCardsChange((prevAll) => {
      const otherCards = prevAll.filter((c) =>
        targetCatId ? c.categoryId !== targetCatId : c.categoryId !== null
      );
      return [...updatedFiltered, ...otherCards];
    });

    try {
      await updateCardsOrder(
        updatedFiltered.map((c) => String(c.id))
      );
    } catch (err) {
      console.error("Error updating cards order in DB:", err);
    }
  };

  // Stable callbacks for Card — memoized so React.memo(Card) can skip re-renders
  // when Canvas re-renders for unrelated reasons (e.g. typing in the add-card input).
  // onCardsChange is a React state-setter whose identity is guaranteed stable.
  const handleCardDelete = useCallback(
    (id: string) => {
      onCardsChange((prev) => prev.filter((c) => c.id !== id));
    },
    [onCardsChange],
  );

  const handleCardUpdate = useCallback(
    (updated: { id: string; type: string; title: string | null; content: string; metadata: any; order: number; categoryId: string | null }) => {
      onCardsChange((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    },
    [onCardsChange],
  );

  const handleCardCreated = useCallback(
    (newCard: any) => {
      onCardsChange((prev) => [...prev, newCard]);
    },
    [onCardsChange],
  );

  const fadeUpVariant = {
    hidden: shouldReduceMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 14 },
    visible: (i: number) => ({
      opacity: 1,
      y: 0,
      transition: shouldReduceMotion
        ? { duration: 0 }
        : {
            duration: 0.4,
            ease: [0.2, 0.7, 0.2, 1],
            delay: i * 0.06,
          },
    }),
  };

  return (
    <div className="flex-1 flex flex-col min-h-screen lg:h-screen relative p-3 sm:p-6 space-y-4 sm:space-y-6 overflow-y-auto bg-background bg-canvas-grid selection:bg-accent selection:text-accent-foreground">
      {/* Drag Border Outline Overlay */}
      {isDragActive && (
        <div
          className="absolute inset-4 border-4 border-dashed border-accent bg-accent/5 backdrop-blur-[2px] z-50 flex items-center justify-center pointer-events-none transition-all duration-300"
        >
          <div className="bg-card border-2 border-foreground p-6 shadow-[6px_6px_0px_0px_var(--foreground)] flex flex-col items-center space-y-3 pointer-events-auto">
            <div className="w-12 h-12 rounded-full border-2 border-accent border-dashed flex items-center justify-center animate-bounce">
              <Plus className="w-6 h-6 text-accent" />
            </div>
            <h3 className="font-display font-bold uppercase tracking-wider text-sm">
              DROP ASSETS TO DEPOSIT
            </h3>
            <p className="font-mono text-[9px] text-muted-foreground uppercase">
              Images, PDFs, or code logs auto-categorized
            </p>
          </div>
        </div>
      )}

      {/* Canvas Top Navigation / Status Header */}
      <motion.header
        custom={1}
        initial="hidden"
        animate="visible"
        variants={fadeUpVariant}
        className="flex flex-wrap gap-2 justify-between items-center border-b border-foreground/10 pb-4 lg:h-16"
      >
        <div className="space-y-1">
          <span className="font-mono text-[10px] text-accent uppercase tracking-widest block font-semibold">
            {activeCategory 
              ? activeSubcategoryId 
                ? `* 03. CATEGORY / ${activeCategory.name} / ${categories.find(c => c.id === activeSubcategoryId)?.name}`
                : `* 03. CATEGORY / ${activeCategory.name}`
              : "* 03. ALL INSTANCES"}
          </span>
          <div className="flex items-center space-x-2 group">
            <h2 className="font-display font-black text-2xl uppercase tracking-tighter text-foreground">
              {activeCategory 
                ? activeSubcategoryId 
                  ? categories.find(c => c.id === activeSubcategoryId)?.name 
                  : activeCategory.name 
                : "PRIMARY CANVAS"}
            </h2>
            {activeCategory && (
              <button
                onClick={() => {
                  const targetCat = activeSubcategoryId 
                    ? categories.find(c => c.id === activeSubcategoryId) 
                    : activeCategory;
                  if (targetCat) {
                    setRenameName(targetCat.name); // Pre-populate!
                    setIsRenameModalOpen(true);
                  }
                }}
                className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1 hover:text-accent transition-all cursor-pointer text-muted-foreground"
                title="Rename Category"
                aria-label="Rename category"
              >
                <Pencil className="w-4 h-4 text-foreground hover:text-accent" />
              </button>
            )}
          </div>
        </div>
        <div className="flex items-center space-x-2 sm:space-x-3 relative h-10">
          {/* Themes Button */}
          <div className="relative h-10" ref={themeMenuRef}>
            <button
              ref={themeTriggerRef}
              onClick={() => {
                setShowThemeMenu(!showThemeMenu);
                setShowProfileMenu(false);
              }}
              className="h-10 bg-card hover:bg-muted text-foreground border-2 border-foreground shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none font-mono text-[10px] uppercase px-3 flex items-center gap-1.5 transition-all cursor-pointer font-bold select-none"
            >
              <Palette className="w-3.5 h-3.5 text-accent" />
              THEME
            </button>

            {showThemeMenu && (
              <div className="absolute right-0 mt-3 w-64 max-w-[calc(100vw-1.5rem)] bg-card border-2 border-foreground shadow-[6px_6px_0px_0px_var(--foreground)] z-50 p-4 space-y-4">
                <div className="space-y-1">
                  <span className="font-mono text-[9px] uppercase font-bold tracking-widest text-accent block">
                    * LIGHT TEMPLATES
                  </span>
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { id: "light-gold", name: "Light Gold", accent: "#FF5A36" },
                      { id: "light-swiss", name: "Light Swiss", accent: "#D82B2B" },
                      { id: "light-forest", name: "Light Forest", accent: "#10B981" },
                    ].map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => handleThemeChange(t.id)}
                        className={`w-full text-left px-2.5 py-1.5 border border-foreground/20 font-mono text-[10px] uppercase flex items-center justify-between transition-colors cursor-pointer ${currentTheme === t.id
                            ? "bg-foreground text-background border-foreground font-bold"
                            : "bg-background hover:bg-muted text-foreground"
                          }`}
                      >
                        <span>{t.name}</span>
                        <span className="w-2.5 h-2.5 rounded-full border border-foreground/30" style={{ backgroundColor: t.accent }} />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="font-mono text-[9px] uppercase font-bold tracking-widest text-accent block">
                    * DARK TEMPLATES
                  </span>
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { id: "dark-gold", name: "Dark Gold", accent: "#F59E0B" },
                      { id: "dark-cyber", name: "Dark Cyber", accent: "#FF2E93" },
                      { id: "dark-mono", name: "Dark Mono", accent: "#FFFFFF" },
                    ].map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => handleThemeChange(t.id)}
                        className={`w-full text-left px-2.5 py-1.5 border border-foreground/20 font-mono text-[10px] uppercase flex items-center justify-between transition-colors cursor-pointer ${currentTheme === t.id
                            ? "bg-foreground text-background border-foreground font-bold"
                            : "bg-background hover:bg-muted text-foreground"
                          }`}
                      >
                        <span>{t.name}</span>
                        <span className="w-2.5 h-2.5 rounded-full border border-foreground/30" style={{ backgroundColor: t.accent }} />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Quick Light/Dark Toggle Button */}
          <button
            onClick={() => {
              const isDark = currentTheme.startsWith("dark-");
              let nextTheme = "light-gold";
              if (isDark) {
                if (currentTheme === "dark-gold") nextTheme = "light-gold";
                else if (currentTheme === "dark-cyber") nextTheme = "light-swiss";
                else if (currentTheme === "dark-mono") nextTheme = "light-forest";
              } else {
                if (currentTheme === "light-gold") nextTheme = "dark-gold";
                else if (currentTheme === "light-swiss") nextTheme = "dark-cyber";
                else if (currentTheme === "light-forest") nextTheme = "dark-mono";
              }
              handleThemeChange(nextTheme);
            }}
            className="h-10 bg-card hover:bg-muted text-foreground border-2 border-foreground shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none px-3 flex items-center justify-center transition-all cursor-pointer font-bold select-none"
            title="Toggle Light/Dark Mode"
            aria-label="Toggle light or dark mode"
          >
            {currentTheme.startsWith("dark-") ? (
              <Sun className="w-4 h-4 text-accent" />
            ) : (
              <Moon className="w-4 h-4 text-accent" />
            )}
          </button>

          {/* User Email Button */}
          <div className="relative h-10" ref={profileMenuRef}>
            <button
              ref={profileTriggerRef}
              type="button"
              aria-label="Account menu"
              aria-haspopup="menu"
              aria-expanded={showProfileMenu}
              onClick={() => {
                setShowProfileMenu(!showProfileMenu);
                setShowThemeMenu(false);
              }}
              className="h-10 bg-card hover:bg-muted text-foreground border-2 border-foreground shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none font-mono text-[11px] px-3 flex items-center gap-1.5 transition-all cursor-pointer font-semibold select-none"
            >
              <User className="w-3.5 h-3.5 text-accent" />
              <span className="hidden sm:inline truncate max-w-[150px]">{user.email}</span>
            </button>

            {showProfileMenu && (
              <div className="absolute right-0 mt-3 w-64 max-w-[calc(100vw-1.5rem)] bg-card border-2 border-foreground shadow-[6px_6px_0px_0px_var(--foreground)] z-50 p-4 space-y-4">
                <div className="space-y-1">
                  <span className="font-mono text-[9px] uppercase font-bold tracking-widest text-accent block">
                    * PROFILE CONTROLS
                  </span>

                  <div className="flex flex-col gap-1.5 w-full my-3">
                    <div className="flex items-center justify-between w-full text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                      <span>STORAGE // {realMB.toFixed(2)} MB OF {maxStorageMB.toFixed(2)} MB</span>
                      <span>{storagePercentage}%</span>
                    </div>
                    <div className="w-full h-4 border-2 border-foreground bg-muted rounded-none overflow-hidden relative shadow-[1px_1px_0px_0px_var(--foreground)]">
                      <div
                        className="h-full bg-accent border-r-2 border-foreground transition-all duration-300"
                        style={{ width: `${storagePercentage}%` }}
                      />
                    </div>
                    <div className="w-full border-t border-dashed border-foreground/20 mt-2.5" />
                  </div>

                  <div className="grid grid-cols-1 gap-2 pt-1">
                    <button
                      onClick={handleExportData}
                      disabled={exportStatus !== null}
                      className="w-full text-left px-2.5 py-1.5 border border-foreground/20 font-mono text-[10px] uppercase bg-background hover:bg-muted text-foreground flex items-center justify-between transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-wait"
                    >
                      <span className="flex items-center gap-1.5">
                        <Download className="w-3 h-3 text-accent" />
                        {exportStatus
                          ? exportStatus.total > 0
                            ? `Exporting ${exportStatus.done}/${exportStatus.total}`
                            : "Exporting…"
                          : "Export Data"}
                      </span>
                    </button>
                    <button
                      onClick={handleImportDataClick}
                      className="w-full text-left px-2.5 py-1.5 border border-foreground/20 font-mono text-[10px] uppercase bg-background hover:bg-muted text-foreground flex items-center justify-between transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5">
                        <Upload className="w-3 h-3 text-accent" />
                        Import Data
                      </span>
                    </button>
                    <button
                      onClick={handleDeleteAccount}
                      className="w-full text-left px-2.5 py-1.5 border border-foreground/20 font-mono text-[10px] uppercase bg-background hover:bg-red-500 hover:text-white flex items-center justify-between transition-colors cursor-pointer text-red-500 hover:border-red-500"
                    >
                      Delete Account
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Hidden Import file input */}
          <input
            id="import-file-input"
            type="file"
            accept=".json"
            onChange={handleImportData}
            className="hidden"
          />

          {/* End Session Button */}
          <button
            onClick={handleLogout}
            className="h-10 bg-muted hover:bg-accent hover:text-accent-foreground text-foreground border-2 border-foreground shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none font-mono text-[10px] uppercase px-3 flex items-center gap-1.5 transition-all cursor-pointer font-bold select-none"
          >
            <LogOut className="w-3.5 h-3.5" />
            End Session
          </button>
        </div>
      </motion.header>

      {/* Quick Add Form Section */}
      <motion.section
        custom={2}
        initial="hidden"
        animate="visible"
        variants={fadeUpVariant}
        className="bg-card border-2 border-foreground p-5 shadow-[4px_4px_0px_0px_var(--foreground)] space-y-4"
      >
          <div className="flex flex-col sm:flex-row justify-between sm:items-center border-b border-foreground/10 pb-3 gap-2">
            <span className="font-mono text-[10px] uppercase font-bold tracking-widest text-accent">
              * ADD CARD TO {activeCategory 
                ? activeSubcategoryId 
                  ? categories.find(c => c.id === activeSubcategoryId)?.name 
                  : activeCategory.name 
                : "INBOX"}
            </span>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => {
                  setCardType("TEXT");
                  setContent("");
                }}
                type="button"
                className={`h-10 px-3 border-2 border-foreground font-mono text-[9px] uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none ${cardType === "TEXT"
                    ? "bg-foreground text-background"
                    : "bg-card hover:bg-muted text-foreground"
                  }`}
              >
                <Type className="w-3.5 h-3.5" />
                Text Snippet
              </button>
              <button
                onClick={() => {
                  setCardType("LINK");
                  setContent("");
                }}
                type="button"
                className={`h-10 px-3 border-2 border-foreground font-mono text-[9px] uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none ${cardType === "LINK"
                    ? "bg-foreground text-background"
                    : "bg-card hover:bg-muted text-foreground"
                  }`}
              >
                <Link2 className="w-3.5 h-3.5" />
                Web Link
              </button>
              <button
                onClick={() => {
                  setCardType("CHECKLIST");
                  setContent("");
                }}
                type="button"
                className={`h-10 px-3 border-2 border-foreground font-mono text-[9px] uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none ${cardType === "CHECKLIST"
                    ? "bg-foreground text-background"
                    : "bg-card hover:bg-muted text-foreground"
                  }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                Checklist
              </button>
              <button
                onClick={() => {
                  setCardType("API_KEY");
                  setContent("");
                }}
                type="button"
                className={`h-10 px-3 border-2 border-foreground font-mono text-[9px] uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none ${cardType === "API_KEY"
                    ? "bg-foreground text-background"
                    : "bg-card hover:bg-muted text-foreground"
                  }`}
              >
                <Key className="w-3.5 h-3.5" />
                API Key
              </button>
            </div>
          </div>

          <form onSubmit={handleCreateCard} className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-1 space-y-1">
                <label className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                  Card Title (Optional)
                </label>
                <input
                  type="text"
                  placeholder="LABEL / NAME"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full bg-background border-2 border-foreground px-3 py-2 font-sans text-xs uppercase focus:outline-none focus:ring-1 focus:ring-accent placeholder:text-foreground/50"
                />
              </div>
              <div className="md:col-span-2 space-y-1">
                <label className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                  {cardType === "TEXT" && "Snippet Text / Markdown"}
                  {cardType === "LINK" && "URL Address"}
                  {cardType === "CHECKLIST" && "Checklist Items (One per line)"}
                  {cardType === "API_KEY" && "Secret Key String"}
                </label>
                <div className="flex gap-2 items-start">
                  {cardType === "TEXT" || cardType === "CHECKLIST" ? (
                    <textarea
                      ref={textareaRef}
                      placeholder={cardType === "TEXT" ? "Enter notes, code blocks, URLs, or checklists (- [ ] task)..." : "Item 1\nItem 2\nItem 3"}
                      value={content}
                      onChange={(e) => setContent(e.target.value)}
                      required
                      rows={1}
                      className="flex-grow bg-background border-2 border-foreground px-3 py-2 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-accent placeholder:text-foreground/50 resize-none min-h-[40px] overflow-hidden"
                    />
                  ) : (
                    <input
                      type={cardType === "LINK" ? "url" : "text"}
                      placeholder={cardType === "LINK" ? "https://example.com/resource" : "sk_live_..."}
                      value={content}
                      onChange={(e) => setContent(e.target.value)}
                      required
                      className="flex-grow bg-background border-2 border-foreground px-3 py-2.5 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-accent placeholder:text-foreground/50 h-10"
                    />
                  )}
                  <button
                    type="submit"
                    disabled={submitting}
                    className="bg-accent hover:bg-accent-hover text-accent-foreground border-2 border-foreground px-4 py-2 font-display font-bold text-xs uppercase tracking-widest shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all flex items-center gap-1.5 cursor-pointer h-10 flex-shrink-0"
                  >
                    {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowRight className="w-3.5 h-3.5" />}
                    COMMIT
                  </button>
                </div>
              </div>
            </div>
          </form>
        </motion.section>

      {/* Subcategory Tab Bar */}
      {activeCategory && (
        <motion.div
          custom={3}
          initial="hidden"
          animate="visible"
          variants={fadeUpVariant}
          className="flex flex-wrap gap-2 border-b-2 border-foreground pb-2"
        >
          {/* Main category tab */}
          <motion.button
            onClick={() => setActiveSubcategoryId(null)}
            className={`px-3 py-1.5 border-2 border-foreground font-mono text-[10px] uppercase font-bold transition-all cursor-pointer ${
              activeSubcategoryId === null
                ? "bg-accent text-accent-foreground shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
                : "bg-card hover:bg-muted text-foreground shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
            }`}
          >
            {activeCategory.name}
          </motion.button>
          
          {/* Subcategory tabs */}
          <AnimatePresence initial={false}>
            {categories
              .filter((c) => c.parentId === activeCategory.id)
              .sort((a, b) => a.order - b.order)
              .map((sub) => (
                <motion.button
                  key={sub.id}
                  initial={{ opacity: 0, scale: 0.95, y: 5 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, y: 5 }}
                  transition={{ duration: 0.2, ease: "easeInOut" }}
                  onClick={() => setActiveSubcategoryId(sub.id)}
                  className={`px-3 py-1.5 border-2 border-foreground font-mono text-[10px] uppercase font-bold transition-all cursor-pointer ${
                    activeSubcategoryId === sub.id
                      ? "bg-accent text-accent-foreground shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
                      : "bg-card hover:bg-muted text-foreground shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
                  }`}
                >
                  {sub.name}
                </motion.button>
              ))}
          </AnimatePresence>
            
          {/* "+" tab */}
          <AnimatePresence mode="wait">
            {showAddSub ? (
              <motion.form
                key="add-sub-form"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 20 }}
                transition={{ duration: 0.2, ease: "easeInOut" }}
                onSubmit={handleCreateSubcategorySubmit}
                className="flex gap-2 items-center"
              >
                <input
                  type="text"
                  placeholder="NEW SUBCATEGORY"
                  value={newSubName}
                  onChange={(e) => setNewSubName(e.target.value)}
                  className="bg-card border-2 border-foreground px-3 py-1.5 font-mono text-[10px] tracking-wider uppercase focus:outline-none focus:ring-1 focus:ring-accent h-10"
                  autoFocus
                />
                <button
                  type="submit"
                  disabled={creatingSub}
                  className="bg-accent text-accent-foreground border-2 border-foreground px-3 py-1.5 shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all flex items-center justify-center cursor-pointer h-10"
                >
                  {creatingSub ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddSub(false);
                    setNewSubName("");
                  }}
                  className="px-3 py-1.5 border-2 border-foreground bg-muted hover:bg-card text-foreground font-mono text-[10px] uppercase font-bold cursor-pointer h-10 shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
                >
                  Cancel
                </button>
              </motion.form>
            ) : (
              <motion.button
                key="add-sub-button"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2, ease: "easeInOut" }}
                onClick={() => setShowAddSub(true)}
                className="px-3 py-1.5 border-2 border-foreground bg-muted hover:bg-card text-foreground font-mono text-[10px] uppercase font-bold cursor-pointer shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
              >
                + Add Sub
              </motion.button>
            )}
          </AnimatePresence>
        </motion.div>
      )}

      {/* Search Bar */}
      {(filteredCards.length > 0 || isSearching) && (
        <motion.div
          custom={4}
          initial="hidden"
          animate="visible"
          variants={fadeUpVariant}
          className="flex items-center gap-3"
        >
          <div className="relative flex-grow max-w-xl">
            <Search className="w-3.5 h-3.5 text-accent absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              role="searchbox"
              aria-label="Search cards in this view"
              placeholder="SEARCH THIS VIEW"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setSearchQuery("");
                  e.currentTarget.blur();
                }
              }}
              className="w-full h-10 bg-card border-2 border-foreground pl-9 pr-10 font-mono text-[11px] uppercase tracking-wider shadow-[2px_2px_0px_0px_var(--foreground)] focus:outline-none placeholder:text-foreground/50"
            />
            {isSearching ? (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  searchInputRef.current?.focus();
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-accent cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            ) : (
              <kbd className="hidden sm:block absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-[9px] text-muted-foreground border border-foreground/20 px-1.5 py-0.5 pointer-events-none">
                /
              </kbd>
            )}
          </div>
          {isSearching && (
            <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground shrink-0" aria-live="polite">
              {visibleCards.length} / {filteredCards.length} MATCH
            </span>
          )}
        </motion.div>
      )}

      {/* Grid Canvas Sortable Section */}
      <motion.section
        custom={5}
        initial="hidden"
        animate="visible"
        variants={fadeUpVariant}
        className="flex-grow"
      >
        {isSearching && visibleCards.length === 0 ? (
          <div className="flex flex-col items-center justify-center border-4 border-dashed border-foreground/10 bg-muted/30 py-16 px-6 text-center space-y-2">
            <h3 className="font-display font-bold uppercase tracking-wider text-sm">
              NO MATCHES
            </h3>
            <p className="font-mono text-[9px] text-muted-foreground uppercase max-w-xs leading-relaxed mx-auto break-words">
              Nothing in this view matches &ldquo;{searchQuery.trim()}&rdquo;. Press Esc to clear.
            </p>
          </div>
        ) : filteredCards.length > 0 ? (
          (() => {
            const activeCard = mounted ? cards.find((c) => String(c.id) === activeId) : undefined;

            // SSR / pre-hydration: render a plain grid without dnd wrappers to avoid
            // dnd-kit hydration mismatches and to ship card HTML in the initial document.
            // Also used while searching: reordering a filtered subset would rewrite
            // the order indexes of the hidden cards.
            if (!mounted || activeCategory === null || isSearching) {
              return (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(min(240px, 100%), 1fr))",
                    gridAutoRows: "1px",
                    gridAutoFlow: "dense",
                    gap: "24px",
                    alignItems: "start",
                  }}
                >
                   {visibleCards.map((card) => (
                      <Card
                        key={card.id}
                        card={card}
                        categories={categories}
                        onDelete={handleCardDelete}
                        onCardUpdate={handleCardUpdate}
                        onCardCreated={handleCardCreated}
                      />
                    ))}
                </div>
              );
            }

            // Post-hydration with an active category: full drag-and-drop grid.
            return (
              <DndContext
                id="canvas-cards-dnd"
                sensors={sensors}
                collisionDetection={rectIntersection}
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
                onDragCancel={() => setActiveId(null)}
                modifiers={[restrictToWindowEdges]}
              >
                <SortableContext
                  items={filteredCards.map((c) => String(c.id))}
                  strategy={masonrySortingStrategy}
                >
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fill, minmax(min(240px, 100%), 1fr))",
                      gridAutoRows: "1px",
                      gridAutoFlow: "dense",
                      gap: "24px",
                      alignItems: "start",
                    }}
                  >
                    {filteredCards.map((card) => (
                      <Card
                        key={card.id}
                        card={card}
                        categories={categories}
                        onDelete={handleCardDelete}
                        onCardUpdate={handleCardUpdate}
                        onCardCreated={handleCardCreated}
                      />
                    ))}
                  </div>
                </SortableContext>

                <DragOverlay>
                  {activeCard ? (
                    <div className="w-full h-fit pointer-events-none select-none">
                      <Card card={activeCard} isOverlay />
                    </div>
                  ) : null}
                </DragOverlay>
              </DndContext>
            );
          })()
        ) : (
          mounted && (
            <div className="flex flex-col items-center justify-center border-4 border-dashed border-foreground/10 rounded bg-muted/30 py-20 px-6 text-center space-y-4">
              <div className="p-3 border-2 border-foreground bg-card shadow-[3px_3px_0px_0px_var(--foreground)]">
                <FileText className="w-8 h-8 text-muted-foreground" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display font-bold uppercase tracking-wider text-sm">
                  NO ASSETS IN THIS VIEW
                </h3>
                <p className="font-mono text-[9px] text-muted-foreground uppercase max-w-xs leading-relaxed mx-auto">
                  Drag and drop files onto the window, or use the quick add form above to place your first canvas card.
                </p>
              </div>
            </div>
          )
        )}
      </motion.section>

      {/* Neo-Brutalist Rename Category Modal */}
      {isRenameModalOpen && activeCategory && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsRenameModalOpen(false);
            }
          }}
          className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center p-4"
        >
          <div className="bg-card border-4 border-foreground p-6 shadow-[6px_6px_0px_0px_var(--foreground)] w-full max-w-md space-y-4">
            <div className="flex justify-between items-center border-b-2 border-foreground pb-2">
              <span className="font-mono text-xs uppercase font-bold tracking-widest text-accent">
                * RENAME CATEGORY
              </span>
              <button
                onClick={() => setIsRenameModalOpen(false)}
                className="font-mono text-xs font-bold hover:text-accent cursor-pointer"
              >
                [CLOSE]
              </button>
            </div>

            <form onSubmit={handleRenameCategorySubmit} className="space-y-4">
              <div className="space-y-1">
                <label className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
                  New Category Name
                </label>
                <input
                  type="text"
                  value={renameName}
                  onChange={(e) => setRenameName(e.target.value)}
                  className="w-full bg-background border-2 border-foreground px-3 py-2 font-display font-semibold text-xs tracking-wider uppercase focus:outline-none focus:ring-1 focus:ring-accent placeholder:text-foreground/50"
                  required
                  autoFocus
                />
              </div>

              <div className="flex gap-2 justify-end pt-2">
                <button
                  type="button"
                  onClick={() => setIsRenameModalOpen(false)}
                  className="px-4 py-2 border-2 border-foreground bg-muted hover:bg-card text-foreground font-mono text-[10px] uppercase font-bold cursor-pointer shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={renaming || !renameName.trim()}
                  className="px-4 py-2 border-2 border-foreground bg-accent text-accent-foreground font-mono text-[10px] uppercase font-bold shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  {renaming ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
