'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import DashboardHeader from '@/components/dashboardHeader'
import Navbar from '@/components/navbar'
import { RequestStatus, SessionContext } from '@/components/session'
import { ApiError, useApi, type Identity } from '@/services/api'

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
    const session = useApi<Identity>('/auth/me', 30000)
    const router = useRouter()
    const expired = session.error instanceof ApiError && session.error.status === 401
    useEffect(() => { if (expired) router.replace('/') }, [expired, router])
    if (!session.data) return <RequestStatus loading={session.loading || expired} error={expired ? undefined : session.error} />

    return (
        <SessionContext.Provider value={{ ...session.data, refreshIdentity: session.reload }}>
            <main className="grid min-h-screen lg:h-screen lg:grid-cols-[minmax(12rem,20%)_1fr]">
                <Navbar />
                <section className="grid min-h-0 min-w-0 grid-rows-[auto_1fr]">
                    <DashboardHeader />
                    {children}
                </section>
            </main>
        </SessionContext.Provider>
    )
}
