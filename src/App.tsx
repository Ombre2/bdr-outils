import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { RequireAuth } from '@/app/RequireAuth'
import { AppShell } from '@/components/layout/AppShell'
import { Toaster } from '@/components/ui/sonner'
import { AccountDetailPage } from '@/features/accounts/AccountDetailPage'
import { AccountsPage } from '@/features/accounts/AccountsPage'
import type { ReactNode } from 'react'
import { ADMIN_SEES_TODAY, homePath } from '@/app/admin-access'
import { AuthProvider, useAuth } from '@/features/auth/AuthProvider'
import { LoginPage } from '@/features/auth/LoginPage'
import { ContactDetailPage } from '@/features/contacts/ContactDetailPage'
import { CadencesPage } from '@/features/cadences/CadencesPage'
import { ContactsPage } from '@/features/contacts/ContactsPage'
import { DashboardPage } from '@/features/dashboard/DashboardPage'
import { ImportExportPage } from '@/features/import-export/ImportExportPage'
import { DirectoryProvider } from '@/features/directory/DirectoryProvider'
import { TodayPage } from '@/features/today/TodayPage'
import { MeetingsPage } from '@/features/meetings/MeetingsPage'
import { InvitationsProvider } from '@/features/meetings/InvitationsProvider'
import { CallHistoryPage } from '@/features/calls/CallHistoryPage'

function Home() {
  const { isAdmin } = useAuth()
  return <Navigate to={homePath(isAdmin)} replace />
}

// Écran masqué à l'admin : un lien direct le renvoie vers son accueil
function NotForAdmin({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  const { isAdmin } = useAuth()
  return isAdmin && hidden ? <Navigate to={homePath(isAdmin)} replace /> : <>{children}</>
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            element={
              <RequireAuth>
                <DirectoryProvider>
                  <InvitationsProvider>
                    <AppShell />
                  </InvitationsProvider>
                </DirectoryProvider>
              </RequireAuth>
            }
          >
            <Route index element={<Home />} />
            <Route path="today" element={<NotForAdmin hidden={!ADMIN_SEES_TODAY}><TodayPage /></NotForAdmin>} />
            <Route path="meetings" element={<MeetingsPage />} />
            <Route path="calls" element={<CallHistoryPage />} />
            <Route path="contacts" element={<ContactsPage />} />
            <Route path="contacts/:id" element={<ContactDetailPage />} />
            <Route path="accounts" element={<AccountsPage />} />
            <Route path="accounts/:id" element={<AccountDetailPage />} />
            <Route path="cadences" element={<CadencesPage />} />
            <Route path="dashboard" element={<DashboardPage />} />
            <Route path="import-export" element={<NotForAdmin hidden><ImportExportPage /></NotForAdmin>} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
      <Toaster position="bottom-right" />
    </AuthProvider>
  )
}
