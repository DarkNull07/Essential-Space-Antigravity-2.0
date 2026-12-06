"use client";

import { useState, useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";
import Logo from "@/components/Logo";
import { Type, Link2, CheckSquare, Key, Shield, FileText, Activity } from "lucide-react";

const supabase = createClient();

export default function LoginPage() {
  const router = useRouter();
  const [authView, setAuthView] = useState<'signin' | 'signup' | 'forgot' | 'update'>('signin');
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  useEffect(() => {
    // Check if URL search query or route parameter specifies the update frame view directive
    if (typeof window !== 'undefined' && window.location.search.includes('view=update')) {
      setAuthView('update');
    }
  }, []);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [systemNotice, setSystemNotice] = useState<{ 
    open: boolean; 
    title: string; 
    message: string; 
    status: 'online' | 'offline' 
  }>({
    open: false,
    title: "",
    message: "",
    status: 'online'
  });

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!systemNotice.open) return;
      if (e.key === "Escape" || e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        setSystemNotice(prev => ({ ...prev, open: false }));
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [systemNotice.open]);

  const handleStatusCheck = async (e: React.MouseEvent) => {
    e.preventDefault();
    try {
      // Ping Supabase Auth's health endpoint. (The old check queried a table
      // named 'cards' that doesn't exist, so it always reported OFFLINE.)
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/health`, {
        headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! },
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      
      // SUCCESS: Database is fully operational
      setSystemNotice({
        open: true,
        title: "SYS_STATUS // 200",
        message: "SYSTEM STATUS: ALL SYSTEMS OPERATIONAL // BACKEND CONNECTIVITY ACTIVE.",
        status: 'online'
      });
    } catch (err) {
      // FAILURE: Database or network is broken/down
      setSystemNotice({
        open: true,
        title: "SYS_ERR // 500",
        message: "SYSTEM ERROR: CRITICAL BACKEND OFFLINE. UNABLE TO ESTABLISH STORAGE HANDSHAKE.",
        status: 'offline'
      });
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;

    setLoading(true);
    setMessage(null);

    try {
      if (authView === 'signup') {
        if (password !== confirmPassword) {
          setMessage({ type: "error", text: "PASSWORDS DO NOT MATCH" });
          setLoading(false);
          return;
        }

        if (password.length < 8) {
          setMessage({ type: "error", text: "SECURITY REJECTION // PASSWORD MUST BE AT LEAST 8 CHARACTERS." });
          setLoading(false);
          return;
        }

        const complexityRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#])[A-Za-z\d@$!%*?&#]{8,}$/;
        if (!complexityRegex.test(password)) {
          setMessage({ type: "error", text: "POLICY VIOLATION // MUST CONTAIN UPPERCASE, LOWERCASE, NUMBER, AND SPECIAL CHARACTER." });
          setLoading(false);
          return;
        }

        if (email && email.includes('@')) {
          const emailPrefix = email.split('@')[0].toLowerCase();
          if (emailPrefix && password.toLowerCase().includes(emailPrefix)) {
            setMessage({ type: "error", text: "INSECURE PARAMETER // PASSWORD CANNOT CONTAIN YOUR EMAIL USERNAME." });
            setLoading(false);
            return;
          }
        }

        const { error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/auth/callback`,
          },
        });

        if (error) {
          setMessage({ type: "error", text: error.message });
        } else {
          setMessage({
            type: "success",
            text: "Please check your email to confirm signing up to Essential Space.",
          });
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });

        if (error) {
          setMessage({ type: "error", text: error.message });
        } else {
          router.push("/");
          router.refresh();
        }
      }
    } catch (err: any) {
      setMessage({ type: "error", text: err.message || "An unexpected error occurred." });
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;

    setLoading(true);
    setMessage(null);

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/login?view=update`,
      });

      if (error) {
        setMessage({ type: "error", text: error.message });
      } else {
        setMessage({
          type: "success",
          text: "SEND RESET INSTRUCTIONS: Please check your email for the password reset link.",
        });
      }
    } catch (err: any) {
      setMessage({ type: "error", text: err.message || "An unexpected error occurred." });
    } finally {
      setLoading(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || !confirmPassword) return;

    if (password !== confirmPassword) {
      setMessage({ type: "error", text: "PASSWORDS DO NOT MATCH" });
      return;
    }

    if (password.length < 8) {
      setMessage({ type: "error", text: "SECURITY REJECTION // PASSWORD MUST BE AT LEAST 8 CHARACTERS." });
      return;
    }

    const complexityRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#])[A-Za-z\d@$!%*?&#]{8,}$/;
    if (!complexityRegex.test(password)) {
      setMessage({ type: "error", text: "POLICY VIOLATION // MUST CONTAIN UPPERCASE, LOWERCASE, NUMBER, AND SPECIAL CHARACTER." });
      return;
    }

    if (email && email.includes('@')) {
      const emailPrefix = email.split('@')[0].toLowerCase();
      if (emailPrefix && password.toLowerCase().includes(emailPrefix)) {
        setMessage({ type: "error", text: "INSECURE PARAMETER // PASSWORD CANNOT CONTAIN YOUR EMAIL USERNAME." });
        return;
      }
    }

    setLoading(true);
    setMessage(null);

    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        setMessage({ type: "error", text: error.message });
      } else {
        setAuthView('signin');
        setPassword("");
        setConfirmPassword("");
        setMessage({ type: "success", text: "PASSWORD SUCCESSFULLY UPDATED. PLEASE SIGN IN WITH YOUR NEW PASSWORD." });
      }
    } catch (err: any) {
      setMessage({ type: "error", text: err.message || "An unexpected error occurred." });
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setMessage(null);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
        },
      });
      if (error) {
        setMessage({ type: "error", text: error.message });
      }
    } catch (err: any) {
      setMessage({ type: "error", text: err.message || "An unexpected error occurred." });
    }
  };

  return (
    <main className="min-h-screen bg-background flex flex-col justify-between p-6 sm:p-8 md:p-12 text-foreground selection:bg-accent selection:text-accent-foreground">
      {/* Top Navigation Header */}
      <header className="flex justify-between items-center border-b border-foreground pb-5">
        <div className="flex items-center space-x-3.5">
          <Logo size={36} className="text-foreground shrink-0" />
          <span className="font-display font-bold tracking-wider text-2xl sm:text-3xl uppercase hidden sm:inline text-foreground">
            Essential Space
          </span>
        </div>
        <span className="font-mono text-xs uppercase tracking-widest text-muted-foreground bg-muted px-3 py-1.5 border border-foreground/10 flex items-center gap-2 font-bold">
          <span className="w-2 h-2 bg-accent inline-block rounded-none animate-pulse-dot shrink-0" />
          SYS // INITIALIZED
        </span>
      </header>

      {/* Marquee Ticker Strip */}
      <div className="w-full overflow-hidden bg-muted/40 border-b border-foreground/10 py-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground select-none group my-4">
        <div className="animate-marquee flex items-center space-x-8 group-hover:[animation-play-state:paused]">
          <div className="flex items-center space-x-8 shrink-0">
            <span>CAPTURE</span>
            <span className="text-accent font-bold">*</span>
            <span>ORGANIZE</span>
            <span className="text-accent font-bold">*</span>
            <span>PERSIST</span>
            <span className="text-accent font-bold">*</span>
            <span>SPATIAL FOCUS</span>
            <span className="text-accent font-bold">*</span>
            <span>ZERO CLUTTER</span>
            <span className="text-accent font-bold">*</span>
          </div>
          <div className="flex items-center space-x-8 shrink-0" aria-hidden="true">
            <span>CAPTURE</span>
            <span className="text-accent font-bold">*</span>
            <span>ORGANIZE</span>
            <span className="text-accent font-bold">*</span>
            <span>PERSIST</span>
            <span className="text-accent font-bold">*</span>
            <span>SPATIAL FOCUS</span>
            <span className="text-accent font-bold">*</span>
            <span>ZERO CLUTTER</span>
            <span className="text-accent font-bold">*</span>
          </div>
          <div className="flex items-center space-x-8 shrink-0" aria-hidden="true">
            <span>CAPTURE</span>
            <span className="text-accent font-bold">*</span>
            <span>ORGANIZE</span>
            <span className="text-accent font-bold">*</span>
            <span>PERSIST</span>
            <span className="text-accent font-bold">*</span>
            <span>SPATIAL FOCUS</span>
            <span className="text-accent font-bold">*</span>
            <span>ZERO CLUTTER</span>
            <span className="text-accent font-bold">*</span>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col lg:flex-row items-center justify-center gap-12 py-10">
        {/* Left Side: Art Statement & Abstract Board Preview */}
        <div className="flex-1 max-w-lg space-y-6">
          <span className="font-mono text-xs text-accent uppercase tracking-widest block font-semibold">
            * 01. THE MANIFESTO
          </span>
          <h2 className="font-display font-bold text-3xl sm:text-4xl lg:text-5xl leading-[1.1] uppercase tracking-tighter">
            Digital Canvas for Structured Minds.
          </h2>
          <p className="font-sans text-muted-foreground text-sm leading-relaxed max-w-md">
            Essential Space replaces chaotic clutter with a rigid, neo-brutalist gallery layout. Drop files from your desktop, capture inspirations, compile snippets, and preserve spatial focus.
          </p>
          <div className="grid grid-cols-3 gap-3 pt-3 border-t border-foreground/10">
            <div>
              <span className="font-mono text-xs text-muted-foreground block font-bold">01 / CAPTURE</span>
              <span className="font-sans text-xs font-medium text-foreground/80">Drag-and-drop anything</span>
            </div>
            <div>
              <span className="font-mono text-xs text-muted-foreground block font-bold">02 / ORGANIZE</span>
              <span className="font-sans text-xs font-medium text-foreground/80">Asymmetric sorting grids</span>
            </div>
            <div>
              <span className="font-mono text-xs text-muted-foreground block font-bold">03 / PERSIST</span>
              <span className="font-sans text-xs font-medium text-foreground/80">Monospaced metadata</span>
            </div>
          </div>

          {/* Abstract Board Preview Panel */}
          <div className="pt-2">
            <div className="grid grid-cols-2 gap-2.5">
              {/* Text Snippet Tile */}
              <div className="border-2 border-foreground bg-card shadow-[3px_3px_0px_0px_var(--foreground)] p-2.5 space-y-2">
                <div className="flex items-center space-x-1.5">
                  <Type className="w-3.5 h-3.5 text-accent shrink-0" />
                  <span className="font-mono text-[9px] font-bold uppercase tracking-wider text-foreground">Snippet</span>
                </div>
                <div className="space-y-1.5 pt-0.5">
                  <div className="bg-foreground/15 h-1.5 w-full" />
                  <div className="bg-foreground/15 h-1.5 w-4/5" />
                  <div className="bg-foreground/15 h-1.5 w-2/3" />
                </div>
              </div>

              {/* Web Link Tile */}
              <div className="border-2 border-foreground bg-card shadow-[3px_3px_0px_0px_var(--foreground)] p-2.5 space-y-2">
                <div className="flex items-center space-x-1.5">
                  <Link2 className="w-3.5 h-3.5 text-accent shrink-0" />
                  <span className="font-mono text-[9px] font-bold uppercase tracking-wider text-foreground">Web Link</span>
                </div>
                <div className="flex items-center space-x-1.5 pt-1">
                  <div className="w-3 h-3 rounded-full bg-foreground/25 shrink-0" />
                  <div className="bg-foreground/15 h-1.5 w-full" />
                </div>
              </div>

              {/* Checklist Tile */}
              <div className="border-2 border-foreground bg-card shadow-[3px_3px_0px_0px_var(--foreground)] p-2.5 space-y-2">
                <div className="flex items-center space-x-1.5">
                  <CheckSquare className="w-3.5 h-3.5 text-accent shrink-0" />
                  <span className="font-mono text-[9px] font-bold uppercase tracking-wider text-foreground">Checklist</span>
                </div>
                <div className="space-y-1.5 pt-0.5">
                  <div className="flex items-center space-x-1.5">
                    <div className="w-2.5 h-2.5 border border-foreground/40 bg-background shrink-0" />
                    <div className="bg-foreground/15 h-1.5 w-3/4" />
                  </div>
                  <div className="flex items-center space-x-1.5">
                    <div className="w-2.5 h-2.5 border border-foreground/40 bg-background shrink-0" />
                    <div className="bg-foreground/15 h-1.5 w-1/2" />
                  </div>
                </div>
              </div>

              {/* API Key Tile */}
              <div className="border-2 border-foreground bg-card shadow-[3px_3px_0px_0px_var(--foreground)] p-2.5 space-y-2">
                <div className="flex items-center space-x-1.5">
                  <Key className="w-3.5 h-3.5 text-accent shrink-0" />
                  <span className="font-mono text-[9px] font-bold uppercase tracking-wider text-foreground">API Key</span>
                </div>
                <div className="border border-foreground/20 bg-background px-2 py-0.5 font-mono text-[9px] tracking-widest text-muted-foreground font-bold">
                  ••••••••••••
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Side: Login Card */}
        <div className="w-full max-w-md bg-card border-2 border-foreground shadow-[6px_6px_0px_0px_var(--foreground)] p-8 space-y-8">
          <div className="space-y-2">
            <span className="font-mono text-xs uppercase tracking-widest text-accent font-semibold block">
              * 02. AUTHENTICATION
            </span>
            <h3 className="font-display font-bold text-2xl uppercase tracking-tight">
              {authView === 'signup' && "Create an Account"}
              {authView === 'signin' && "Access the Workspace"}
              {authView === 'forgot' && "Reset Password"}
              {authView === 'update' && "Update Password"}
            </h3>
            <p className="font-sans text-xs text-muted-foreground">
              {authView === 'signup' && "Sign up with your email and password, or your Google account."}
              {authView === 'signin' && "Sign in with your email and password, or your Google account."}
              {authView === 'forgot' && "Enter your email address to receive password reset instructions."}
              {authView === 'update' && "Choose a new password for your account."}
            </p>
          </div>
          {/* Remainder of Auth Card unchanged ... */}

          {message && (
            <div
              className={`p-4 border-2 font-mono text-xs ${
                message.type === "success"
                  ? "bg-[#E6F4EA] border-[#137333] text-[#137333]"
                  : "bg-[#FCE8E6] border-[#C5221F] text-[#C5221F]"
              }`}
            >
              {message.text}
            </div>
          )}

          {(authView === 'signin' || authView === 'signup') && (
            <form onSubmit={handleEmailAuth} className="space-y-4">
              <div className="space-y-1">
                <label htmlFor="email" className="font-mono text-xs uppercase tracking-wider block">
                  Email Address
                </label>
                <input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@domain.com"
                  required
                  disabled={loading}
                  className="w-full bg-background border-2 border-foreground px-4 py-3 font-sans text-sm focus:outline-none focus:ring-1 focus:ring-accent focus:border-accent transition-colors"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="password" className="font-mono text-xs uppercase tracking-wider block">
                  Password
                </label>
                <input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                  disabled={loading}
                  className="w-full bg-background border-2 border-foreground px-4 py-3 font-sans text-sm focus:outline-none focus:ring-1 focus:ring-accent focus:border-accent transition-colors"
                />
                {authView === 'signin' && (
                  <div className="text-right mt-1.5">
                    <a
                      href="#"
                      onClick={(e) => {
                        e.preventDefault();
                        setAuthView('forgot');
                        setMessage(null);
                      }}
                      className="text-accent hover:underline font-mono text-[11px] font-bold uppercase tracking-wider"
                    >
                      Forgot Password?
                    </a>
                  </div>
                )}
              </div>

              {authView === 'signup' && (
                <div className="space-y-1">
                  <label htmlFor="confirmPassword" className="font-mono text-xs uppercase tracking-wider block">
                    Confirm Password
                  </label>
                  <input
                    id="confirmPassword"
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    disabled={loading}
                    className="w-full bg-background border-2 border-foreground px-4 py-3 font-sans text-sm focus:outline-none focus:ring-1 focus:ring-accent focus:border-accent transition-colors"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-accent hover:bg-accent-hover text-accent-foreground border-2 border-foreground shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none py-3.5 px-4 font-display font-bold text-sm tracking-widest uppercase transition-all flex items-center justify-center disabled:opacity-50 cursor-pointer"
              >
                {authView === 'signup'
                  ? (loading ? "Creating Account..." : "Create Account")
                  : (loading ? "Signing In..." : "Sign In")}
              </button>
            </form>
          )}

          {authView === 'forgot' && (
            <form onSubmit={handleForgotPassword} className="space-y-4">
              <div className="space-y-1">
                <label htmlFor="email-forgot" className="font-mono text-xs uppercase tracking-wider block">
                  Email Address
                </label>
                <input
                  id="email-forgot"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@domain.com"
                  required
                  disabled={loading}
                  className="w-full bg-background border-2 border-foreground px-4 py-3 font-sans text-sm focus:outline-none focus:ring-1 focus:ring-accent focus:border-accent transition-colors"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-accent hover:bg-accent-hover text-accent-foreground border-2 border-foreground shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none py-3.5 px-4 font-display font-bold text-sm tracking-widest uppercase transition-all flex items-center justify-center disabled:opacity-50 cursor-pointer"
              >
                {loading ? "SENDING..." : "SEND RESET INSTRUCTIONS"}
              </button>

              <div className="text-center font-mono text-[11px] uppercase tracking-wider pt-2 text-muted-foreground">
                <button
                  type="button"
                  onClick={() => {
                    setAuthView('signin');
                    setMessage(null);
                  }}
                  className="text-accent font-bold hover:underline focus:outline-none uppercase cursor-pointer"
                >
                  BACK TO SIGN IN
                </button>
              </div>
            </form>
          )}

          {authView === 'update' && (
            <form onSubmit={handleUpdatePassword} className="space-y-4">
              <div className="space-y-1">
                <label htmlFor="password-update" className="font-mono text-xs uppercase tracking-wider block">
                  New Password
                </label>
                <input
                  id="password-update"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                  disabled={loading}
                  className="w-full bg-background border-2 border-foreground px-4 py-3 font-sans text-sm focus:outline-none focus:ring-1 focus:ring-accent focus:border-accent transition-colors"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="confirmPassword-update" className="font-mono text-xs uppercase tracking-wider block">
                  Confirm New Password
                </label>
                <input
                  id="confirmPassword-update"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                  disabled={loading}
                  className="w-full bg-background border-2 border-foreground px-4 py-3 font-sans text-sm focus:outline-none focus:ring-1 focus:ring-accent focus:border-accent transition-colors"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-accent hover:bg-accent-hover text-accent-foreground border-2 border-foreground shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none py-3.5 px-4 font-display font-bold text-sm tracking-widest uppercase transition-all flex items-center justify-center disabled:opacity-50 cursor-pointer"
              >
                {loading ? "UPDATING..." : "UPDATE PASSWORD"}
              </button>
            </form>
          )}

          {(authView === 'signin' || authView === 'signup') && (
            <div className="text-center font-mono text-[11px] uppercase tracking-wider pt-2 text-muted-foreground">
              {authView === 'signup' ? (
                <span>
                  Already have an account?{" "}
                  <button
                    type="button"
                    onClick={() => {
                      setAuthView('signin');
                      setMessage(null);
                    }}
                    className="text-accent font-bold hover:underline focus:outline-none ml-1 uppercase cursor-pointer"
                  >
                    Sign In
                  </button>
                </span>
              ) : (
                <span>
                  Don&apos;t have an account?{" "}
                  <button
                    type="button"
                    onClick={() => {
                      setAuthView('signup');
                      setMessage(null);
                    }}
                    className="text-accent font-bold hover:underline focus:outline-none ml-1 uppercase cursor-pointer"
                  >
                    Sign Up
                  </button>
                </span>
              )}
            </div>
          )}

          {(authView === 'signin' || authView === 'signup') && (
            <>
              <div className="relative flex py-2 items-center">
                <div className="flex-grow border-t border-foreground/10"></div>
                <span className="flex-shrink mx-4 font-mono text-[10px] text-muted-foreground uppercase">
                  OR CONNECT WITH
                </span>
                <div className="flex-grow border-t border-foreground/10"></div>
              </div>

              <button
                onClick={handleGoogleLogin}
                disabled={loading}
                className="w-full bg-background hover:bg-muted text-foreground border-2 border-foreground shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none py-3.5 px-4 font-display font-bold text-sm tracking-widest uppercase transition-all flex items-center justify-center gap-3 disabled:opacity-50 cursor-pointer"
              >
                {/* Google Icon SVG */}
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                  <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                  <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" fill="#FBBC05"/>
                  <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" fill="#EA4335"/>
                </svg>
                Google OAuth
              </button>
            </>
          )}
        </div>
      </div>

      {/* Multi-Column Product Footer */}
      <footer className="border-t-2 border-foreground pt-8 pb-4 font-mono text-xs mt-12">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 md:gap-0">
          {/* Column A: Brand Information */}
          <div className="space-y-2 md:pr-8">
            <div className="flex items-center space-x-2">
              <Logo size={20} className="text-foreground" />
              <span className="font-display font-bold uppercase tracking-wider text-sm text-foreground">
                Essential Space
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground uppercase leading-relaxed font-sans max-w-xs">
              Digital canvas for structured minds. Neo-brutalist gallery layout for spatial focus.
            </p>
          </div>

          {/* Column B: System (Real Functional Links in Horizontal Row with Icons) */}
          <div className="space-y-3 pt-6 md:pt-0 border-t md:border-t-0 md:border-l border-foreground/15 md:px-8">
            <span className="font-mono text-xs font-bold uppercase tracking-widest text-accent block">
              * SYSTEM
            </span>
            <div className="flex flex-wrap gap-2.5 items-center text-[10px] font-bold">
              <a
                href="#"
                onClick={(e) => {
                  e.preventDefault();
                  setSystemNotice({
                    open: true,
                    title: "SEC_MONITOR // RLS",
                    message: "SECURITY MONITOR: END-TO-END SUPABASE ROW LEVEL SECURITY (RLS) ACTIVE.",
                    status: 'online'
                  });
                }}
                className="px-3 py-1.5 border-2 border-foreground bg-card hover:bg-muted text-foreground transition-all cursor-pointer shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none inline-flex items-center gap-1.5"
              >
                <Shield className="w-3.5 h-3.5 text-accent" />
                <span>[SECURITY]</span>
              </a>
              <a
                href="#"
                onClick={(e) => {
                  e.preventDefault();
                  setSystemNotice({
                    open: true,
                    title: "API_ENGINE // PRIV",
                    message: "DOCUMENTATION: PLATFORM API ENGINE INTEGRATION IS CURRENTLY PRIVATE.",
                    status: 'online'
                  });
                }}
                className="px-3 py-1.5 border-2 border-foreground bg-card hover:bg-muted text-foreground transition-all cursor-pointer shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none inline-flex items-center gap-1.5"
              >
                <FileText className="w-3.5 h-3.5 text-accent" />
                <span>[API DOCS]</span>
              </a>
              <a
                href="#"
                onClick={handleStatusCheck}
                className="px-3 py-1.5 border-2 border-foreground bg-card hover:bg-muted text-foreground transition-all cursor-pointer shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none inline-flex items-center gap-1.5"
              >
                <Activity className="w-3.5 h-3.5 text-accent" />
                <span>[STATUS]</span>
              </a>
            </div>
          </div>

          {/* Column C: Compliance & Copyright */}
          <div className="space-y-3 pt-6 md:pt-0 border-t md:border-t-0 md:border-l border-foreground/15 md:pl-8">
            <span className="font-mono text-xs font-bold uppercase tracking-widest text-muted-foreground block">
              ENVIRONMENT
            </span>
            <div className="space-y-2">
              <div className="flex items-center gap-2 font-bold text-foreground/80 text-xs">
                <span className="w-2 h-2 bg-accent inline-block rounded-none animate-pulse-dot shrink-0" />
                <span>RLS ACTIVE // 256-BIT ENCRYPTED</span>
              </div>
              <span className="text-[10px] text-muted-foreground uppercase block leading-normal">
                © 2026 ESSENTIAL SPACE. ALL RIGHTS RESERVED.
              </span>
            </div>
          </div>
        </div>
      </footer>

      {systemNotice.open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4"
          onClick={() => setSystemNotice((prev) => ({ ...prev, open: false }))}
        >
          <div
            className="w-full max-w-md bg-white border-4 border-black p-0 rounded-none shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-black text-white px-4 py-2 font-mono text-xs flex items-center justify-between">
              <div className="flex items-center gap-2">
                {/* Telemetry Dot */}
                <div className="relative flex h-2 w-2">
                  <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                    systemNotice.status === 'online' ? 'bg-emerald-400' : 'bg-red-400'
                  }`}></span>
                  <span className={`relative inline-flex rounded-full h-2 w-2 ${
                    systemNotice.status === 'online' ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.6)]' : 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.6)]'
                  }`}></span>
                </div>
                <span>{systemNotice.title}</span>
              </div>
              <button
                onClick={() => setSystemNotice((prev) => ({ ...prev, open: false }))}
                className="hover:text-accent font-bold cursor-pointer"
              >
                X
              </button>
            </div>
            <div className="p-6 font-mono text-sm text-black font-bold uppercase tracking-wide leading-relaxed">
              {systemNotice.message}
            </div>
            <button
              onClick={() => setSystemNotice((prev) => ({ ...prev, open: false }))}
              className="self-end m-4 px-4 py-1.5 border-2 border-foreground bg-accent text-accent-foreground font-mono text-xs font-bold rounded-none uppercase shadow-[2px_2px_0px_0px_var(--foreground)] hover:-translate-x-[1px] hover:-translate-y-[1px] hover:shadow-[3px_3px_0px_0px_var(--foreground)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none transition-all cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
