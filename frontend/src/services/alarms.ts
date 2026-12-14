import type { Resource } from './analysis'

const hour = 3_600_000
const day = 24 * hour

export type AlarmSeverity = 'critical' | 'warning' | 'info'
export type Alarm = {
    id: string
    meter: string
    resource: Resource
    zone: string
    severity: AlarmSeverity
    title: string
    detail: string
    occurredAt: number
    resolvedAt?: number
}

export const activityPeriods = {
    '24h': { bucket: 2 * hour, count: 12, label: '24h' },
    '7d': { bucket: day, count: 7, label: '7d' },
    '30d': { bucket: 3 * day, count: 10, label: '30d' },
    year: { bucket: 28 * day, count: 13, label: '1 año' },
} as const

export type AlarmPeriod = keyof typeof activityPeriods

export function getAlarmOverview(alarms: readonly Alarm[], zone: string, alarmReference: number) {
    const selected = alarms.filter((alarm) => !zone || alarm.zone === zone)
    const open = selected.filter((alarm) => alarm.resolvedAt === undefined)
    const resolved = selected.filter((alarm) => alarm.resolvedAt !== undefined)
    const recentlyCreated = selected.filter((alarm) => alarm.occurredAt > alarmReference - day)
    const previouslyCreated = selected.filter((alarm) =>
        alarm.occurredAt > alarmReference - 2 * day && alarm.occurredAt <= alarmReference - day,
    )
    return {
        selected,
        open,
        resolved,
        activeCount: open.filter((alarm) => alarm.severity !== 'info').length,
        informationalCount: open.filter((alarm) => alarm.severity === 'info').length,
        recentlyResolvedCount: resolved.filter(({ resolvedAt }) => (resolvedAt ?? 0) > alarmReference - day).length,
        recentCount: recentlyCreated.length,
        recentChange: recentlyCreated.length - previouslyCreated.length,
    }
}

export function getAlarmActivity(alarms: readonly Alarm[], period: AlarmPeriod, alarmReference: number) {
    const { bucket, count } = activityPeriods[period]
    const end = alarmReference
    const start = period === 'year' ? end - 365 * day : end - bucket * count
    return Array.from({ length: count }, (_, index) => {
        const to = end - bucket * (count - 1 - index)
        const from = index === 0 ? start : to - bucket
        const total = alarms.filter(({ occurredAt }) => occurredAt > from && occurredAt <= to).length
        return { from, to, total }
    })
}
