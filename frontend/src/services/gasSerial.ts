import { preview, type Operation } from './gasPreview'

type Port = {
    open(config: { baudRate: number; dataBits: number; stopBits: number; parity: string }): Promise<void>
    readable: ReadableStream<Uint8Array>
    writable: WritableStream<Uint8Array>
    close(): Promise<void>
}

export function selectPort() {
    const serial = (navigator as Navigator & {serial?: { requestPort(): Promise<Port> }}).serial
    if (!serial) throw Error('Usa Chrome o Edge de escritorio por HTTPS con el adaptador conectado.')
    return serial.requestPort()
}

export type Settings = {
    prepaid: boolean; flag: boolean; adjust: number; overdraft: number; warn: number; close: boolean
}

export function parseSettings(p: string, v: string): Settings {
    function field(pattern: RegExp, source = p) {
        const value = pattern.exec(source)?.[1]
        if (!value) throw Error('Respuesta incompleta. Comprueba la versión del equipo.')
        return value
    }
    return {
        prepaid: field(/PREPAID:\s*using\s+(ON|OFF)\b/i).toUpperCase() === 'ON',
        flag: field(/PREPAID:\s*valve_owe\s+(ON|OFF)\b/i).toUpperCase() === 'ON',
        adjust: Number(field(/PREPAID:\s*purchases_amount\s+(\d+)\s*L\b/i)),
        overdraft: Number(field(/PREPAID:\s*overdraft_amount\s+(\d+)\s*L\b/i)),
        warn: Number(field(/PREPAID:\s*warn_amount\s+(\d+)\s*L\b/i)),
        close: field(/VCLOSE:\s*PREPAID\s+using\s+(ON|OFF)\b/i,v).toUpperCase() === 'ON'
    }
}

export type Change = {op: Operation; value: string; token: string; before: Settings}
export async function exchange(port: Port, code: string, change?: Change, active = () => true) {
    await port.open({baudRate:2400, dataBits:8, stopBits:1, parity:'none'})
    let issued = false
    try {
        async function ask(command: string) {
            if (!active()) throw Error('Operación cancelada.')
            const reader = port.readable.getReader()
            const writer = port.writable.getWriter()
            const timer = setTimeout(() => { void reader.cancel().catch(()=>{}); void writer.abort().catch(()=>{}) }, 6500)
            try {
                await writer.write(new TextEncoder().encode(command + '\r\n'))
                let response = ''
                const decoder = new TextDecoder()
                while (response.length < 4096) {
                    const chunk = await reader.read()
                    if (chunk.done) break
                    response += decoder.decode(chunk.value,{stream:true})
                    if (/(^|[\r\n])\s*(ERROR|FAIL)/i.test(response)) throw Error('El equipo rechazó la solicitud.')
                    if (/(^|[\r\n])\s*OK[ \t]*[\r\n]/.test(response)) return response
                }
                throw Error('Sin respuesta completa del puerto.')
            } finally {
                clearTimeout(timer)
                writer.releaseLock()
                reader.releaseLock()
            }
        }
        const identify = async () => {
            const id = /\+TNO:\s*(\d{14})\b/.exec(await ask('AT+TNO?'))?.[1]
            if (!id || id !== code) throw Error('El número del equipo conectado no coincide con la ficha.')
        }
        const read = async () => parseSettings(await ask('AT+PREPAID?'), await ask('AT+VCLOSE?'))
        await identify()
        const current = await read()
        if (!change) return current
        if (JSON.stringify(change.before)!==JSON.stringify(current)) throw Error('La configuración cambió. Consulta el equipo otra vez.')
        const {op, value, token} = change
        if (!/^[!-~]{1,256}$/.test(token)) throw Error('Token no válido.')
        const requested = preview(op, value, current.adjust)
        if (!requested || !/^AT\+(PREPAID=[0-4],-?\d+|VCLOSE=2,1)$/.test(requested.command)) throw Error('Parámetros inválidos.')
        const target = op==='adjust' ? requested.total : op==='overdraft' || op==='warn' ? Number(value) : true
        if (current[op]===target) throw Error('El equipo ya tiene ese valor.')
        const permission = await ask('AT+ENCRYPTDATA='+token)
        if (!/elec seals open success/i.test(permission)) throw Error('El equipo no confirmó el permiso del fabricante.')
        await identify()
        if (!active()) throw Error('Operación cancelada.')
        issued = true
        await ask(requested.command)
        const after = await read()
        if (after[op] !== target) throw Error('Resultado inesperado.')
        return after
    } catch (error) {
        if (issued) throw Error('Resultado sin verificar. No repitas la operación. Consulta el equipo y revisa el valor real.')
        throw error
    } finally {
        await port.close().catch(()=>{})
    }
}
