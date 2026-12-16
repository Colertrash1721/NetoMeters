import assert from 'node:assert/strict'
import { exchange } from './gasSerial.ts'
const code='20260618000002'
function mock(opts={}) {
    let channel, amount=65
    const commands=[]
    const readable=new ReadableStream({start(c){channel=c}})
    const writable=new WritableStream({write(packet){
        const line=new TextDecoder().decode(packet)
        assert(line.endsWith('\r\n'))
        const cmd=line.trim()
        commands.push(cmd)
        let result
        if(cmd==='AT+TNO?')result='+TNO: '+code
        else if(cmd==='AT+PREPAID?')result='+PREPAID: using ON\r\n+PREPAID: valve_owe ON\r\n+PREPAID: purchases_amount '+amount+' L\r\n+PREPAID: overdraft_amount 10 L\r\n+PREPAID: warn_amount 20 L'
        else if(cmd==='AT+VCLOSE?')result='+VCLOSE: PREPAID using ON'
        else if(cmd==='AT+ENCRYPTDATA=test')result=opts.refuse?'ERROR':'elec seals open success!!!'
        else if(cmd==='AT+PREPAID=2,500'){if(!opts.stale)amount+=500;result=''}
        else throw Error('unexpected command')
        for(const s of [result+'\r\nO','K\r\n'])channel.enqueue(new TextEncoder().encode(s))
    }})
    return {readable,writable,commands,open:async opt=>assert.equal(opt.baudRate,2400),close:async()=>{}}
}
const port=mock()
const before=await exchange(port,code)
assert.equal(before.adjust,65)
assert.equal(port.commands.length,3)
const change={before,op:'adjust',value:'500',token:'test'}
const other=mock()
await assert.rejects(exchange(other,'99999999999999',change),/coincide/)
assert.deepEqual(other.commands,['AT+TNO?'])
const denied=mock({refuse:true})
await assert.rejects(exchange(denied,code,change))
assert(!denied.commands.includes('AT+PREPAID=2,500'))
await assert.rejects(exchange(mock(),code,{...change,token:'test\r\nAT'}))
await assert.rejects(exchange(mock({stale:true}),code,change),/sin verificar/)
assert.equal((await exchange(mock(),code,change)).adjust,565)
console.log('Serial isolated checks OK')
