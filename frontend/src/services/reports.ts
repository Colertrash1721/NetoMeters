import { resources, type Analysis, type Resource } from './analysis'

export const reportTypes = {
    summary: { name: 'Reporte de consumo general', label: 'Resumen general', description: 'Consumo y cobertura del período' },
    zones: { name: 'Reporte por zona', label: 'Consumo por zona', description: 'Totales y participación por zona' },
    history: { name: 'Reporte histórico', label: 'Serie histórica', description: 'Lecturas agregadas por fecha y hora' },
}

export type ReportType = keyof typeof reportTypes

export type ReportFilters = {
    resource: Resource
    start: string
    end: string
    zone: string
    type: ReportType
}

export function createReportCsv(filters: ReportFilters, report: Analysis) {
    const { label, unit } = resources[filters.resource]
    const metadata = [
        ['Reporte', reportTypes[filters.type].name],
        ['Servicio', label],
        ['Inicio', filters.start],
        ['Fin', filters.end],
        ['Zona', filters.zone || 'Todas las zonas'],
        ['Unidad', unit],
    ]
    const tables: Record<ReportType, (string | number)[][]> = {
        summary: [
            ['Indicador', 'Valor'],
            ['Consumo total', report.readingCount ? report.total.toFixed(2) : 'Sin lecturas'],
            ['Días con lecturas', report.daysWithReadings],
            ['Medidores con lecturas', report.ranking.length],
            ['Variación frente al período anterior (%)', report.change?.toFixed(2) ?? 'Sin datos'],
        ],
        zones: [
            ['Zona', `Consumo (${unit})`, 'Participación (%)'],
            ...report.zones.map(({ name, value }) => [name, value.toFixed(2), report.total > 0 ? (100 * value / report.total).toFixed(2) : '0.00']),
        ],
        history: [
            ['Fecha y hora', `Consumo (${unit})`],
            ...report.history.map(({ time, value }) => [time, value.toFixed(2)]),
        ],
    }
    return '\uFEFF' + [...metadata, [], ...tables[filters.type]]
        .map((row) => row.map((cell) => `"${(typeof cell === 'string' && /^[=+@\-\t\r]/.test(cell) ? `'${cell}` : String(cell)).replaceAll('"', '""')}"`).join(',')).join('\r\n')
}
