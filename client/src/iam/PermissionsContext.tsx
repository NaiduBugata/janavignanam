import { createContext, useContext, type ReactNode } from "react";
import type { IamUserProfile } from "./iamTypes";
import { hasAnyPerm, hasPerm } from "./permissions";

interface PermissionsContextValue {
  token: string;
  user: Partial<IamUserProfile> | null;
  permissions: string[];
  permissionsLoaded: boolean;
  hasPermission: (permId: string) => boolean;
  hasAnyPermission: (permIds: readonly string[]) => boolean;
}

const defaultValue: PermissionsContextValue = {
  token: "",
  user: null,
  permissions: [],
  permissionsLoaded: false,
  hasPermission: () => false,
  hasAnyPermission: () => false,
};

const PermissionsContext = createContext<PermissionsContextValue>(defaultValue);

export function PermissionsProvider({
  token,
  user,
  permissions,
  permissionsLoaded,
  children,
}: {
  token: string;
  user: Partial<IamUserProfile> | null;
  permissions: string[] | undefined;
  permissionsLoaded: boolean;
  children: ReactNode;
}) {
  const effective = Array.isArray(permissions) ? permissions : [];
  return (
    <PermissionsContext.Provider
      value={{
        token,
        user,
        permissions: effective,
        permissionsLoaded,
        hasPermission: (permId: string) => hasPerm(effective, permId),
        hasAnyPermission: (permIds: readonly string[]) =>
          hasAnyPerm(effective, permIds),
      }}
    >
      {children}
    </PermissionsContext.Provider>
  );
}

export function usePermissions(): PermissionsContextValue {
  return useContext(PermissionsContext);
}
