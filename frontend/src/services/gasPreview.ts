// Only preview commands. No transport, storage or credentials.
export type Operation = 'prepaid' | 'flag' | 'adjust' | 'overdraft' | 'warn' | 'close'
export const labels = {
    prepaid: 'Activar prepago', flag: 'Marcar cierre por deuda', adjust: 'Ajustar compra (± L)',
    overdraft: 'Sobregiro permitido (L)', warn: 'Alerta de saldo bajo (L)', close: 'Cierre automático por deuda'
}

export function preview(op: Operation, input: string, purchased?: number, counter?: number) {
    const quantity = ['adjust','overdraft','warn'].includes(op)
    const n = quantity ? Number(input) : 1
    if (quantity && (!/^-?\d+$/.test(input) || !Number.isSafeInteger(n) || n > 2147483647 ||
        n < -2147483648 || (op === 'adjust' ? n === 0 : n < 0))) return null
    const id = {prepaid:0,flag:1,adjust:2,overdraft:3,warn:4,close:2}[op]
    const command = op === 'close' ? 'AT+VCLOSE=2,1' : 'AT+PREPAID=' + id + ',' + n
    if (op !== 'adjust') return { command }
    const bytes = new Uint8Array(6)
    bytes[0] = 12
    new DataView(bytes.buffer).setInt32(1, n, true)
    bytes[5] = 1 // Example FID only
    const total = purchased == null ? null : purchased + n
    if (total !== null && (total < 0 || total > 4294967295)) return null
    return { command, frame: Array.from(bytes, b => b.toString(16).padStart(2,'0')).join(' ').toUpperCase(),
        total, balance: total == null || counter == null ? null : total - counter }
}

// The two bit masks are the existing device settings, never inferred from valve status.
export function previewClose(openMask: number, closeMask: number) {
    if (![openMask, closeMask].every(n => Number.isInteger(n) && n >= 0 && n <= 255)) return null
    return [8, openMask, closeMask | 4, 1].map(n => n.toString(16).padStart(2,'0')).join(' ').toUpperCase()
}
