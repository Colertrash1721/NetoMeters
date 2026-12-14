export const resources = {
    electricity: { label: 'Electricidad', unit: 'kWh', icon: 'bx-bolt' },
    gas: { label: 'Gas', unit: 'm³', icon: 'bxs-flame' },
    water: { label: 'Agua', unit: 'm³', icon: 'bx-droplet' },
}

export type Resource = keyof typeof resources
export type Analysis = {
    start: string
    end: string
    latest: string | null
    history: { time: string; value: number }[]
    ranking: { name: string; value: number }[]
    zones: { name: string; value: number }[]
    total: number
    change: number | null
    peak: { time: string; value: number } | null
    hourly: boolean
    daysWithReadings: number
    readingCount: number
}

export function analysisPath(resource: Resource, days: number, end = '', zone = '') {
    const params = new URLSearchParams({ service: resource, days: String(days) })
    if (end) params.set('end', end)
    if (zone) params.set('zone', zone)
    return `/analysis?${params}`
}
