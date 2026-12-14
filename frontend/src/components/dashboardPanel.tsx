import type { ReactNode } from 'react'

export default function DashboardPanel({ title, icon, children }: { title: string; icon: string; children: ReactNode }) {
    return (
        <section className="min-w-0 rounded-xl border border-[#15365b] bg-[#07182e] p-4">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                <i aria-hidden="true" className={`bx ${icon} text-xl text-[#00c9c1]`} />
                {title}
            </h2>
            {children}
        </section>
    )
}
