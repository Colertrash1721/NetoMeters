'use client'
import { useState } from 'react'
import { api, useApi, type Meter } from '@/services/api'

const states = {waiting:'Pendiente del siguiente reporte',attempted:'Envío iniciado · pendiente de comprobar',confirmed:'Compra verificada por el medidor',expired:'Caducada',cancelled:'Cancelada',changed:'Cancelada por cambio de condiciones',review:'Saldo sin confirmar · revisar antes de repetir'}
type Item = {id:string; created:string; amount:number; target:number; state:keyof typeof states; observed?:number}
type Data = {enabled:boolean; purchase:number|null; total:number|null; rows:Item[]}
const button='rounded bg-teal-700 p-2 font-semibold text-white disabled:opacity-50'
export default function GasCredit({meter}:{meter:Meter}){
    const path='/meters/'+meter.id+'/gas-credit'
    const {data,error,reload}=useApi<Data>(path,5000)
    const [value,setValue]=useState('')
    const [busy,setBusy]=useState(false)
    const [msg,setMsg]=useState('')
    const last=data?.rows[0]
    const blocked=last && ['waiting','attempted','review'].includes(last.state)
    const amount=Number(value)
    const base=data?.purchase
    const valid=base!=null && /^\d+$/.test(value) && amount>0 && amount<=2147483647 && amount+base<=4294967295
    async function submit(cancel=false){
        if(busy || (!cancel && (!valid || blocked))) return
        if(!cancel && !window.confirm('Recarga física de '+amount+' L para '+meter.code+'. Compra resultante '+(Number(base)+amount)+' L. El equipo puede abrir automáticamente la válvula al recuperar saldo. ¿Autorizar un único envío?'))return
        setBusy(true)
        try {
            await api(cancel?path+'/'+last?.id+'/cancel':path,'POST',cancel?undefined:{
                request_id:crypto.randomUUID(), code:meter.code, amount, purchase:base, confirmed:true})
            setValue('');setMsg(cancel?'Solicitud cancelada.':'Solicitud registrada. Espera la verificación del equipo.')
        }catch(e){setMsg((e as Error).message)}
        finally{reload();setBusy(false)}
    }
    return <details className="rounded-lg border border-teal-800 p-3">
        <summary className="cursor-pointer text-teal-300 font-semibold">Recarga física por UDP</summary>
        <div className="mt-3 grid gap-3">
            <p className="text-amber-200">La recarga puede abrir automáticamente la válvula. Solo para el banco de pruebas aislado. Queda en cola hasta el próximo reporte válido o hasta que la canceles. Nunca se reenvía automáticamente.</p>
            {error && <p>{error.message}</p>}
            {data && !data.enabled && <p>Equipo sin origen autorizado para recargas.</p>}
            {data?.enabled && !blocked && <>
                <label>Litros a sumar<input className="block w-full rounded bg-[#102940] p-2" inputMode="numeric" value={value} onChange={e=>setValue(e.target.value)} disabled={busy}/></label>
                {valid && <p>Compra {base} → {base+amount} L · Saldo previsto {base+amount-Number(data.total)} L</p>}
                <button disabled={!valid||busy} onClick={()=>submit()} className={button}>Revisar recarga de {meter.code}</button>
            </>}
            {last?.state==='waiting' && <button className={button} disabled={busy} onClick={()=>submit(true)}>Cancelar antes del envío</button>}
            <div role="status">{msg}</div>
            {data?.rows.map(row=><div key={row.id} className="rounded bg-[#102940] p-2">
                <b>+{row.amount} L · {states[row.state]}</b>
                <p>Compra prevista {row.target} L {row.observed!=null && '· Reportada '+row.observed+' L'}</p>
                <small>{new Date(row.created).toLocaleString('es-DO')}</small>
            </div>)}
        </div>
    </details>
}
