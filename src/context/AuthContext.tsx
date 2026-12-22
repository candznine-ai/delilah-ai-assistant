import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import {
  auth,
  db,
  googleProvider,
  isFirebaseConfigured,
  AppUser,
  SUPER_ADMIN_EMAIL,
  isSuperAdminEmail,
  handleFirestoreError,
  OperationType,
} from "../lib/firebase";
import { signInWithPopup, signOut } from "firebase/auth";
import { doc, setDoc, updateDoc, collection, getDocs } from "firebase/firestore";

export interface AdminAuditLog {
  id: string;
  actorEmail: string;
  action: string;
  target: string;
  details: string;
  timestamp: string;
}

export interface AuthConfigStatus {
  hasPin: boolean;
  hasPassword: boolean;
  usingDefaultPin: boolean;
}

interface AuthContextType {
  currentUser: AppUser | null;
  loading: boolean;
  mode: "user" | "admin";
  isAdmin: boolean;
  isFirebaseLive: boolean;
  authConfig: AuthConfigStatus;
  unlockAdmin: (credential: string) => Promise<{ ok: boolean; error?: string }>;
  lockAdmin: () => Promise<void>;
  refreshSession: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  updateUserRole: (uid: string, newRole: "admin" | "user") => Promise<void>;
  toggleUserStatus: (uid: string) => Promise<void>;
  getAllUsers: () => Promise<AppUser[]>;
  auditLogs: AdminAuditLog[];
  addAuditLog: (action: string, target: string, details: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const LOCAL_USERS_KEY = "delilah_system_users";
const LOCAL_AUDIT_LOGS_KEY = "delilah_admin_audit_logs";

const ADMIN_USER_PROFILE: AppUser = {
  uid: "admin-adnan-root",
  email: SUPER_ADMIN_EMAIL,
  displayName: "Adnan (Admin)",
  role: "admin",
  createdAt: new Date().toISOString(),
  lastLoginAt: new Date().toISOString(),
  status: "active",
};

const PUBLIC_GUEST_PROFILE: AppUser = {
  uid: "guest-user-mode",
  email: "guest@delilah.web",
  displayName: "User Mode",
  role: "user",
  createdAt: new Date().toISOString(),
  lastLoginAt: new Date().toISOString(),
  status: "active",
};

const DEFAULT_USERS: AppUser[] = [
  ADMIN_USER_PROFILE,
  {
    uid: "user-public-01",
    email: "guest@delilah.web",
    displayName: "Public Visitor",
    role: "user",
    createdAt: new Date(Date.now() - 3600000 * 24 * 2).toISOString(),
    lastLoginAt: new Date().toISOString(),
    status: "active",
  },
];

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [mode, setMode] = useState<"user" | "admin">("user");
  const [currentUser, setCurrentUser] = useState<AppUser | null>(PUBLIC_GUEST_PROFILE);
  const [loading, setLoading] = useState<boolean>(true);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [authConfig, setAuthConfig] = useState<AuthConfigStatus>({
    hasPin: true,
    hasPassword: false,
    usingDefaultPin: true,
  });

  useEffect(() => {
    try {
      const stored = localStorage.getItem(LOCAL_AUDIT_LOGS_KEY);
      if (stored) {
        setAuditLogs(JSON.parse(stored));
      } else {
        const initialLogs: AdminAuditLog[] = [
          {
            id: "log-init",
            actorEmail: "system",
            action: "SYSTEM_INITIALIZE",
            target: "DELILAH Security",
            details: "Server-verified User Mode / Admin Mode PIN gate initialized",
            timestamp: new Date().toISOString(),
          },
        ];
        setAuditLogs(initialLogs);
        localStorage.setItem(LOCAL_AUDIT_LOGS_KEY, JSON.stringify(initialLogs));
      }
    } catch {}
  }, []);

  const addAuditLog = useCallback(
    async (action: string, target: string, details: string) => {
      const newLog: AdminAuditLog = {
        id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        actorEmail: mode === "admin" ? SUPER_ADMIN_EMAIL : "guest@delilah.web",
        action,
        target,
        details,
        timestamp: new Date().toISOString(),
      };

      setAuditLogs((prev) => {
        const updated = [newLog, ...prev].slice(0, 100);
        try {
          localStorage.setItem(LOCAL_AUDIT_LOGS_KEY, JSON.stringify(updated));
        } catch {}
        return updated;
      });

      if (db && isFirebaseConfigured && mode === "admin") {
        try {
          await setDoc(doc(db, "audit_logs", newLog.id), newLog);
        } catch {}
      }
    },
    [mode]
  );

  const refreshSession = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/session", { credentials: "same-origin" });
      if (res.ok) {
        const data = await res.json();
        const adminActive = Boolean(data.isAdmin);
        setMode(adminActive ? "admin" : "user");
        setCurrentUser(adminActive ? ADMIN_USER_PROFILE : PUBLIC_GUEST_PROFILE);
        if (data.authConfig) {
          setAuthConfig(data.authConfig);
        }
      }
    } catch (err) {
      console.warn("[Auth] Could not verify server session:", err);
      setMode("user");
      setCurrentUser(PUBLIC_GUEST_PROFILE);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const unlockAdmin = async (credential: string): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch("/api/auth/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ credential }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        await addAuditLog("ADMIN_UNLOCK_FAILED", "auth/unlock", data.error || "Invalid PIN/Password attempt");
        return { ok: false, error: data.error || "Invalid PIN or Password." };
      }

      setMode("admin");
      setCurrentUser({ ...ADMIN_USER_PROFILE, lastLoginAt: new Date().toISOString() });
      await addAuditLog("ADMIN_UNLOCKED", SUPER_ADMIN_EMAIL, "Admin Mode unlocked via server-verified PIN/Password");
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || "Network error verifying credentials." };
    }
  };

  const lockAdmin = async (): Promise<void> => {
    try {
      await fetch("/api/auth/lock", {
        method: "POST",
        credentials: "same-origin",
      });
    } catch {}
    setMode("user");
    setCurrentUser(PUBLIC_GUEST_PROFILE);
    await addAuditLog("ADMIN_LOCKED", "auth/lock", "Switched back to public User Mode");
  };

  const signInWithGoogle = async () => {
    if (auth && isFirebaseConfigured) {
      await signInWithPopup(auth, googleProvider);
    }
  };

  const signOutUser = async () => {
    if (auth && isFirebaseConfigured) {
      await signOut(auth);
    }
    await lockAdmin();
  };

  const getAllUsers = async (): Promise<AppUser[]> => {
    if (db && isFirebaseConfigured) {
      try {
        const querySnapshot = await getDocs(collection(db, "users"));
        const fbUsers: AppUser[] = [];
        querySnapshot.forEach((docSnap) => {
          fbUsers.push(docSnap.data() as AppUser);
        });
        if (fbUsers.length > 0) return fbUsers;
      } catch {}
    }

    try {
      const local = localStorage.getItem(LOCAL_USERS_KEY);
      if (local) return JSON.parse(local);
    } catch {}

    localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(DEFAULT_USERS));
    return DEFAULT_USERS;
  };

  const updateUserRole = async (uid: string, newRole: "admin" | "user") => {
    if (mode !== "admin") {
      throw new Error("Unauthorized: Admin Mode required.");
    }
    const users = await getAllUsers();
    const updated = users.map((u) => {
      if (u.uid === uid) {
        if (isSuperAdminEmail(u.email) && newRole !== "admin") {
          throw new Error("Cannot demote primary Super Administrator.");
        }
        return { ...u, role: newRole };
      }
      return u;
    });
    localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(updated));

    if (db && isFirebaseConfigured) {
      try {
        await updateDoc(doc(db, "users", uid), { role: newRole });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
      }
    }
    await addAuditLog("ROLE_CHANGE", uid, `Role changed to ${newRole.toUpperCase()}`);
  };

  const toggleUserStatus = async (uid: string) => {
    if (mode !== "admin") {
      throw new Error("Unauthorized: Admin Mode required.");
    }
    const users = await getAllUsers();
    const targetUser = users.find((u) => u.uid === uid);
    if (!targetUser) return;
    if (isSuperAdminEmail(targetUser.email)) {
      throw new Error("Cannot suspend Super Administrator.");
    }
    const nextStatus: "active" | "suspended" = targetUser.status === "active" ? "suspended" : "active";
    const updated = users.map((u) => (u.uid === uid ? { ...u, status: nextStatus } : u));
    localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(updated));

    if (db && isFirebaseConfigured) {
      try {
        await updateDoc(doc(db, "users", uid), { status: nextStatus });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
      }
    }
    await addAuditLog("USER_STATUS_CHANGE", targetUser.email, `Account status shifted to ${nextStatus.toUpperCase()}`);
  };

  const isAdmin = mode === "admin";

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        loading,
        mode,
        isAdmin,
        isFirebaseLive: isFirebaseConfigured,
        authConfig,
        unlockAdmin,
        lockAdmin,
        refreshSession,
        signInWithGoogle,
        signOutUser,
        updateUserRole,
        toggleUserStatus,
        getAllUsers,
        auditLogs,
        addAuditLog,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
