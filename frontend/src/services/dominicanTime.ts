const timeZone = 'America/Santo_Domingo'
const stamp = new Intl.DateTimeFormat('es-DO', {
    timeZone, dateStyle: 'medium', timeStyle: 'medium', hour12: true,
})
const clock = new Intl.DateTimeFormat('es-DO', {
    timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

// Naive API timestamps from SQLite use UTC. Leave explicit offsets intact.
function instant(value: string | number) {
    return new Date(typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+$/.test(value) ? value+'Z' : value)
}

export function dominicanTime(value: string | number) {
    const date = instant(value)
    return Number.isNaN(date.getTime()) ? '—' : stamp.format(date)
}

export function dominicanClock(value: string | number) {
    const date = instant(value)
    return Number.isNaN(date.getTime()) ? '—' : clock.format(date)
}
