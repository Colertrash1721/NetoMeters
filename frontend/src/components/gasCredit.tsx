'use client'
import { dominicanTime } from '@/services/dominicanTime'
import { useState } from 'react'
import { api, useApi, type Meter } from '@/services/api'

const states = {
    waiting:'En cola', attempted:'Envío iniciado · falta otro reporte', confirmed:'Verificado por reporte',
    expired:'Caducada', cancelled:'Cancelada', changed:'Cancelada por cambio de condiciones',
    review:'El resultado no coincide · revisar sin repetir'
}
type Item = {
    id:string; created:string; sent?:string; received?:string; kind:'credit'|'valve'; amount?:number; target:number
    state:keyof typeof states; observed?:number; until?:number; mode?:string
}
type Data = {
    enabled:boolean; purchase:number|null; total:number|null; rows:Item[]; mode:string|null
    can_approve:boolean; can_open:boolean; valve:number|null
}
const button='rounded bg-teal-700 p-2 font-semibold text-white disabled:opacity-50'
const valve=(n:number|null)=>n===0?'Abierta':n===1?'Cerrada':'Sin estado válido'
const label=(row:Item)=>row.kind==='credit'?'Comprar '+row.amount+' L':row.target===0?'Abrir válvula':'Cerrar válvula'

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
    async function submit(action:'credit'|'open'|'close'|'approve'|'cancel'){
        if(busy || !data) return
        const existing=action==='cancel'||action==='approve'
        if(existing ? !last : blocked || (action==='credit'&&!valid)) return
        const title=action==='credit'?'Comprar '+amount+' L. Puede abrir la válvula automáticamente.':
            action==='approve'?'Confirmo la presencia de un técnico autorizado y su aprobación para los próximos 5 minutos. '+label(last!):
            action==='cancel'?'Cancelar orden pendiente':action==='open'?'Abrir válvula':'Cerrar válvula'
        if(!window.confirm('Orden física · '+meter.code+'\n'+title+'\n'+
            (existing?'¿Confirmar?':'Se guardará hasta un reporte válido. ¿Autorizar un único envío?')))return
        setBusy(true)
        try {
            if(existing){
                await api(path+'/'+last!.id+'/'+action,'POST',action==='approve'?{code:meter.code,onsite:true}:undefined)
            }else{
                const request={request_id:crypto.randomUUID(),code:meter.code,confirmed:true}
                if(action==='credit') await api(path,'POST',{...request,amount,purchase:base})
                else await api('/meters/'+meter.id+'/gas-valve','POST',{...request,action})
            }
            setValue('')
            setMsg(action==='cancel'?'Orden cancelada.':action==='approve'?'Autorización registrada.':'Orden en cola. Espera la verificación del equipo.')
        } catch(e){setMsg((e as Error).message)}
        finally{reload();setBusy(false)}
    }
    return <section className="grid gap-3 rounded-lg border border-teal-800 p-3">
        <h4 className="font-semibold text-teal-300">Comprar gas y controlar válvula · UDP físico</h4>
        <p className="text-amber-200">Una compra puede abrir la válvula. Las órdenes esperan el siguiente reporte válido, normalmente cada 24 h. No se reenvían automáticamente. No usar para emergencias.</p>
        {error && <p>{error.message}</p>}
        {data && !data.enabled && <p>Equipo sin autorización física para esta ruta UDP.</p>}
        {data?.enabled && <>
            <p>{data.mode==='SERVICE'?'En servicio · otro administrador debe confirmar la presencia del técnico dentro de los 5 minutos anteriores al reporte.':'Banco aislado'} · Válvula {valve(data.valve)}</p>
            {!blocked && <>
                <div className="grid grid-cols-2 gap-2">
                    <button className={button} disabled={busy||!data.can_open} onClick={()=>submit('open')}>Abrir válvula</button>
                    <button className={button} disabled={busy||data.valve==null||data.valve===1} onClick={()=>submit('close')}>Cerrar válvula</button>
                </div>
                {!data.can_open && data.valve!==0 && <p>Para abrir se requiere un reporte de válvula cerrada, saldo positivo y sin alarmas.</p>}
                <label>Litros a comprar<input className="block w-full rounded bg-[#102940] p-2" inputMode="numeric" value={value} onChange={e=>setValue(e.target.value)} disabled={busy}/></label>
                {valid && <p>Compra {base} → {base+amount} L · Saldo previsto {base+amount-Number(data.total)} L</p>}
                <button disabled={!valid||busy} onClick={()=>submit('credit')} className={button}>Comprar gas</button>
            </>}
        </>}
        <div role="status">{msg}</div>
        {data?.rows.map(row=><div key={row.id} className="grid gap-2 rounded bg-[#102940] p-2">
            <b>{label(row)} · {states[row.state]}</b>
            {row.kind==='credit' && <p>Compra prevista {row.target} L {row.observed!=null && '· Reportada '+row.observed+' L'}</p>}
            {row.kind==='valve' && row.observed!=null && <p>Reportada · {valve(row.observed)}</p>}
            <small>Solicitud · {dominicanTime(row.created)}</small>
            {row.sent && <small>Intento · {dominicanTime(row.sent)}</small>}
            {row.received && <small>Estado recibido · {dominicanTime(row.received)}</small>}
            {row.state==='waiting' && <>
                {row.mode==='SERVICE' && <>
                    <p>{row.until && row.until*1000>Date.now()?'Autorizada hasta '+dominicanTime(row.until*1000):'Falta autorización presencial de otro administrador.'}</p>
                    {data.can_approve && <button className={button} disabled={busy} onClick={()=>submit('approve')}>Autorizar con técnico presente</button>}
                </>}
                <button className={button} disabled={busy} onClick={()=>submit('cancel')}>Cancelar antes del envío</button>
            </>}
        </div>)}
    </section>
}
