import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import {randomBytes} from 'node:crypto'
import {spawn} from 'node:child_process'
import {parseImportBuffer,evaluateShopRefund168h,readSpreadsheetRows} from '../packages/core-engine/src/index.ts'
import {DateTime} from 'luxon'
import * as XLSX from 'xlsx'
const token=randomBytes(24).toString('hex'), day=86400000, host='127.0.0.1'
let addr=''
const shops=new Map()
const defs=[
 ['tm','天猫','山岚咖啡旗舰店',300,6,18,'林晓','咖啡机','密封圈松动'],
 ['jd','京东','方寸家居专营店',200,5,4,'周宁','折叠置物架','尺寸不合'],
 ['dy','抖店','青谷户外用品店',180,3,0,'罗楠','露营灯','缺少配件'],
 ['pdd','拼多多','麦田日用专卖店',150,4,6,'陈晨','旅行杯','颜色偏差'],
 ['tb','淘宝','白屿生活馆',80,1,2,'许静','餐垫','颜色偏差']]
function stop(msg){throw new Error('!'+msg)}
function inspect(shop,orders,refunds,start,end,demo,issues=[],hash=''){
 const batches=['orders','refunds'].slice(0,refunds?2:1).map(t=>({id:shop.id+t,shopId:shop.id,dataType:t,dataOrigin:demo?'DEMO':'REAL',coverageStartUtc:start,coverageEndUtc:end,isCoverageVerified:true,importedAt:end}))
 const result=evaluateShopRefund168h({shop,batches,orders,refunds:refunds||[],parseIssues:issues})
 result.evidences=result.evidences.map(({orderIdRef,subOrderIdRef,compositeKey,...r})=>r)
 const item={shop,result,demo,hash}
 shops.set(shop.id,item);return item
}
function demo(i){
 const [id,platform,name,n,prev,curr,ownerName,prod,reason]=defs[i]
 const shop={id,platform,site:'中国',name,ownerName,reportTimezone:'Asia/Shanghai',defaultCurrency:'CNY'}
 const T=Date.parse('2026-12-18T00:00:00+08:00'), iso=t=>new Date(t).toISOString()
 const orders=[],refunds=[]
 for(let k=0;k<2;k++) for(let j=0;j<n;j++){
  const ref=k?curr:prev, prime=j<Math.floor(n/5),paid=T-(21-7*k-j%7)*day+(9+j%9)*3600000
  const num=10000+k*n+j
  const common={shopId:id,platform,site:shop.site,orderId:id+'-O-'+num,subOrderId:id+'-S-'+num,sourceRowNo:k*n+j+2,currency:'CNY',dataOrigin:'DEMO'}
  orders.push({...common,sku:prime?'SKU-X':'SKU-Y',productName:prime?prod+' · 标准款':prod+' · 轻享款',paidAtUtc:iso(paid),isPaid:true,amount:prime?169:99,batchId:id+'orders'})
  const a=Math.ceil(ref*(k?2/3:1/3))
  if(prime?j<a:j-Math.floor(n/5)<ref-a)refunds.push({...common,refundId:'R'+num,sourceRowNo:refunds.length+2,refundOutcome:'SUCCEEDED',refundSuccessAtUtc:iso(paid+(16+j%64)*3600000),refundAmount:prime?169:99,refundReason:prime?reason:'买家取消',batchId:id+'refunds'})
 }
 return inspect(shop,orders,i===2?null:refunds,iso(T-21*day),iso(T),true)
}
defs.forEach((_,i)=>demo(i))
const templates={
 orders:[['主订单号','子订单号','商品SKU','商品名称','支付时间','支付状态','支付金额','币种'],['O-10001','LINE-10001','杯子-A','陶瓷杯','2026-11-29 08:00:00','已支付',98,'CNY'],['O-10002','LINE-10002','杯子-A','陶瓷杯','2026-12-06 08:00:00','已退款',98,'CNY']],
 refunds:[['子订单号','退款流水号','退款状态','退款成功时间','退款金额','币种','退款原因','仅退运费'],['LINE-10002','R-10002','退款成功','2026-12-07 15:00:00',98,'CNY','尺寸不合','否']]
}
function ingest(v){
 const name=String(v.name||'').trim().slice(0,40), platform=String(v.platform||'').trim().slice(0,30),site=String(v.site||'').trim().slice(0,20)
 if(!name||!platform||!site||!v.complete)stop('填写店铺、平台、站点，并确认报表覆盖范围。')
 const zone=v.zone, date=DateTime.fromISO(v.end,{zone})
 if(!date.isValid)stop('请检查时区和截止日期。')
 const end=date.toUTC().toISO(),start=date.toUTC().minus({hours:504}).toISO()
 const id='u'+Buffer.from(JSON.stringify([platform,site,name])).toString('base64url')
 const shop={id,name,platform,site,reportTimezone:zone,defaultCurrency:'',ownerName:'本机'}
 const parse=(dataType,b64)=>{
  if(!b64)stop('请选择两份文件。')
  let buffer=Buffer.from(b64,'base64')
  if(buffer.length>5000000)stop('单表最多 5 MB。')
  if(buffer[0]!==80&&buffer[1]!==75&&buffer[0]!==239) buffer=Buffer.concat([Buffer.from([239,187,191]),buffer])
  let p
  try{p=parseImportBuffer({buffer,shop,dataType,batchId:id+dataType,dataOrigin:'REAL'})}catch{stop('无法读取，请使用 UTF-8 CSV 或 XLSX 模板。')}
  if(!p.totalRows){
    const sheet=XLSX.read(buffer,{type:'buffer',raw:true,sheetRows:2})
    const h=XLSX.utils.sheet_to_json(sheet.Sheets[sheet.SheetNames[0]],{header:1})[0]||[]
    if(dataType!=='refunds'||!['子订单号','退款状态','退款成功时间'].every(f=>h.includes(f)))stop('空表请保留退款模板的中文表头。订单表不能为空。')
    if(!v.zero)stop('退款表为空。请另行确认该时段确实没有退款。')
  }else{
   const keys=dataType==='orders'?['subOrderId','paidAt','paymentStatus']:['subOrderId','refundStatus','refundSuccessAt']
   if(!keys.every(f=>p.mappingUsed[f]))stop('缺少必要列，请对照'+(dataType==='orders'?'订单':'退款')+'模板检查列名。')
  }
  const bad=p.issues.find(e=>e.severity==='error')
  if(bad)stop((dataType==='orders'?'订单':'退款')+'表第 '+bad.sourceRowNo+' 行需修正（'+bad.code+'）。请检查时间与子订单号。')
  if(p.refunds.some(r=>r.refundOutcome==='UNKNOWN'||(r.refundOutcome==='SUCCEEDED'&&!r.refundSuccessAtUtc)))stop('退款状态不明确或缺少完成时间，请按模板修正。')
  if(p.totalRows>20000)stop('试用版单表最多 2 万行。')
  return p
 }
 const o=parse('orders',v.orders),r=parse('refunds',v.refunds)
 const byId=new Map()
 for(const a of o.orders){
   if(!a.paymentStatus)stop('请明确每笔订单的支付状态。')
   if(byId.has(a.subOrderId))stop('订单表有重复的子订单号，请先去重。')
   byId.set(a.subOrderId,a)
 }
 if(!o.orders.some(a=>a.isPaid&&a.paidAtUtc>=start&&a.paidAtUtc<end))stop('所选 21 天内没有已支付订单，请检查截止日期。')
 for(const a of r.refunds){
   const row=byId.get(a.subOrderId)
   if(a.refundOutcome==='SUCCEEDED'&&row&&(!row.isPaid||Date.parse(a.refundSuccessAtUtc)<Date.parse(row.paidAtUtc)))stop('退款与支付状态或先后次序冲突，请核对原表。')
 }
 return inspect(shop,o.orders,r.refunds,start,end,false,[...o.issues,...r.issues],o.fileHash.slice(0,16)+r.fileHash.slice(0,16))
}
const endpoints={ds:'https://api.deepseek.com/chat/completions',glm:'https://open.bigmodel.cn/api/paas/v4/chat/completions'}
async function analyze(v){
 const s=shops.get(v.id)
 if(!s||s.hash!==v.hash||s.result.status==='DATA_ISSUE'||!v.allow)stop('请重新选择数据完整的店铺并确认发送范围。')
 const {currNumer,currDenom,prevNumer,prevDenom,deltaPctPoints}=s.result
 const data={currNumer,currDenom,prevNumer,prevDenom,deltaPctPoints}
 let url=endpoints[v.provider]
 if(v.provider==='qw'){
  if(!/^[a-zA-Z0-9-]{1,80}$/.test(v.ws))stop('请填写百炼北京地域的工作空间 ID。')
  url='https://'+v.ws+'.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions'
 }
 const allowed={ds:/^deepseek-[a-z0-9.-]+$/,glm:/^glm-[a-z0-9.-]+$/,qw:/^qwen[a-z0-9.-]+$/}
 if(!['qw','ds','glm'].includes(v.provider)||!allowed[v.provider].test(v.model)||!v.key?.trim()||v.key.length>500)stop('检查国内模型名称和 API Key。')
 const body={model:v.model,messages:[{role:'system',content:'你是内部电商巡检助手。用中文纯文本，不超过180字，写现象、两条具体核查动作和局限性。数据为同店相邻两周订单在支付后不足168小时内成功退款的子订单数与支付子订单数。curr为本批，prev为上批，Numer为退款数，Denom为支付数。任一分母不足100时强调样本不足。只依据数字，不能猜测原因或作因果判断。'},{role:'user',content:JSON.stringify(data)}],max_tokens:1200,stream:false}
 let res
 try{res=await fetch(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Authorization:'Bearer '+v.key.trim()},body:JSON.stringify(body),signal:AbortSignal.timeout(45000)})}catch{stop('模型服务连接失败或超时，本地结果仍可用。')}
 if(!res.ok)stop('模型返回 HTTP '+res.status+'，请检查密钥、额度、模型权限和地域。')
 const a=await res.json(),answer=a.choices?.[0]?.message?.content
 if(typeof answer!=='string'||!answer.trim())stop('模型未返回有效文本，请使用本地结论。')
 return {answer:answer.slice(0,1500)}
}
const server=http.createServer(async(req,res)=>{
 const send=(obj,code=200,type='application/json; charset=UTF-8')=>{res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});res.end(typeof obj==='string'||Buffer.isBuffer(obj)?obj:JSON.stringify(obj))}
 try{
  if('http://'+req.headers.host!==addr)return send({},403)
  const u=req.url
  if(req.method==='GET'){
   if(['/', '/ui.js','/ui.css'].includes(u)){
    const s=fs.readFileSync(path.join(__dirname,u==='/'?'index.html':u.slice(1)),'utf8')
    return send(s.replace('TOKEN_HERE',token),200,u==='/'?'text/html; charset=utf-8':u.endsWith('js')?'text/javascript; charset=utf-8':'text/css')
   }
   if(['/orders.xlsx','/refunds.xlsx'].includes(u)){
    const wb=XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(templates[u.split('.')[0].slice(1)]),'示例')
    return send(XLSX.write(wb,{type:'buffer',bookType:'xlsx'}),200,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
   }
   if(u==='/favicon.ico')return send('',204)
   return send({},404)
  }
  if(req.method!=='POST'||req.headers.origin!==addr||req.headers['x-local']!==token)return send({},403)
  let raw=''
  for await(const part of req){raw+=part;if(raw.length>15000000)stop('文件过大。')}
  const v=JSON.parse(raw)
  if(u==='/list')return send([...shops.values()])
  if(u==='/import')return send(ingest(v))
  if(u==='/analyze')return send(await analyze(v))
  if(u==='/clear'){for(const [id,s] of shops)if(!s.demo)shops.delete(id);return send({})}
  return send({},404)
 }catch(e){return send({error:e.message?.startsWith('!')?e.message.slice(1):'操作未完成，请核对输入与文件格式。'},400)}
})
if(require.main===module){
 server.on('error',e=>{if(e.code==='EADDRINUSE')server.listen(0,host);else throw e})
 server.on('listening',()=>{
   addr='http://'+host+':'+server.address().port
   console.log('Local: '+addr+'    Ctrl+C to exit')
   if(!process.argv.includes('--test'))spawn('rundll32.exe',['url.dll,FileProtocolHandler',addr],{windowsHide:true,detached:true,stdio:'ignore'}).unref()
 })
 server.listen(18762,host)
}
export {analyze,shops}
