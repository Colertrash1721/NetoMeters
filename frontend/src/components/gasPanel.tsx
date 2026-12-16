'use client'

import { useState } from 'react'
import { useIdentity } from './session'
import { labels, preview, previewClose, type Operation } from '@/services/gasPreview'
import PhysicalGas from './physicalGas'
import type { Reading, Meter } from '@/services/api'

export default function GasPanel({data, meter}: {meter: Meter; data?: Reading['metadata']}) {
    const { user } = useIdentity()
    const [op, setOp] = useState<Operation>('adjust')
    const [value, setValue] = useState('')
    const [open, setOpen] = useState('')
    const [close, setClose] = useState('')
    const purchase = data?.purchase_l
    const counter = data?.total_l
    const remaining = purchase == null || counter == null ? null : purchase - counter
    const example = preview(op, value, purchase, counter)
    const masks = /^\d+$/.test(open) && /^\d+$/.test(close) ? previewClose(Number(open), Number(close)) : null
    const field = 'w-full rounded border border-slate-600 bg-[#0c213b] px-3 py-2 mt-1'
    return <section className="rounded-lg border border-[#15365b] bg-[#07182e] p-4 text-sm">
        <h3 className="font-semibold text-slate-100">Volumen de gas · Último reporte</h3>
        <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
            <span>Comprado <b>{purchase == null ? '—' : purchase + ' L'}</b></span>
            <span>Acumulado <b>{counter == null ? '—' : counter + ' L'}</b></span>
            <span>Saldo calculado <b className={remaining !== null && remaining < 0 ? 'text-amber-300' : 'text-teal-300'}>{remaining == null ? '—' : remaining + ' L'}</b></span>
        </div>
        <p className="mt-1 text-xs text-slate-400">Compra menos consumo acumulado. No incluye el sobregiro ni confirma si el prepago está habilitado.</p>
        {user.role === 'admin' && meter.state !== 'inactive' && <PhysicalGas meter={meter} />}
        {user.role === 'admin' && <details className="mt-4 border-t border-slate-700 pt-3">
            <summary className="cursor-pointer font-semibold text-teal-300">Comandos de gas · Simulador</summary>
            <p className="my-3 text-amber-200">Solo simulación. No se transmite ni se guarda ningún cambio en el medidor.</p>
            <div className="grid gap-3 sm:grid-cols-2">
                <label>Operación<select className={field} value={op} onChange={e => {setOp(e.target.value as Operation);setValue('')}}>
                    {Object.entries(labels).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
                </select></label>
                {['adjust','overdraft','warn'].includes(op) && <label>Litros enteros<input className={field} value={value} placeholder={op === 'adjust' ? 'Ej. 500 o -100' : 'Ej. 100'} onChange={e=>setValue(e.target.value)}/></label>}
                {op === 'close' && <>
                    <label>Máscara de apertura actual<input className={field} placeholder="0 a 255" value={open} onChange={e=>setOpen(e.target.value)}/></label>
                    <label>Máscara de cierre actual<input className={field} placeholder="0 a 255" value={close} onChange={e=>setClose(e.target.value)}/></label>
                </>}
            </div>
            <div aria-live="polite" className="my-3 grid gap-2 rounded bg-[#102940] p-3">
                {!example ? 'Indica litros enteros válidos. El ajuste debe ser distinto de cero y la compra resultante no puede ser negativa.' : <>
                    <div>Vista previa AT · <code>{example.command}</code></div>
                    {example.frame && <div>ZYMSG simulado · <code>{example.frame}</code></div>}
                    {example.total != null && <div>Compra simulada <b>{example.total} L</b> · Saldo simulado <b>{example.balance == null ? '—' : example.balance + ' L'}</b></div>}
                    {op === 'close' && <p>{masks ? 'ZYMSG simulado · ' + masks : 'Para simular 08 se requieren ambas máscaras actuales de 0 a 255. Se conservan los demás eventos.'}</p>}
                </>}
            </div>
            <p className="text-xs leading-5 text-slate-300">Consultas locales del manual · AT+PREPAID? y AT+VCLOSE? por serie o infrarrojo, 2400 baudios, 8N1, CRLF. El permiso AT+ENCRYPTDATA dura 10 minutos. No introduzcas tokens aquí. Las tramas ZYMSG muestran solo la capa de aplicación, con FID de ejemplo 01.</p>
        </details>}
    </section>
}
