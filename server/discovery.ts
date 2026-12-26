import {hideContact} from './intake.js'

export type Need = {kind:'home'|'vehicle'|'open';query:string;city?:string;intent?:'rent'|'buy';limit?:number;rooms?:number;ready?:boolean;answered?:boolean}
const cities=/الجبيل|الرياض|جدة|جده|الخبر|الدمام|القطيف|مكة|مكه|المدينة|ينبع|الاحساء|الظهران|ابها|الطائف|تبوك|القصيم|بريدة|جازان|حائل|البحرين|دبي/
const area=(text:string)=>text.match(cities)?.[0]??text.match(/(?:^|\s)(?:في|بمدينة|مدينة)\s+([ء-ي]{3,})/)?.[1]
const normalize=(s:string)=>s.replace(/[أإآ]/g,'ا').replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)%16))
const housing=/شق[هة]|شقق|فيلا|دوبلكس|عقار|استراح[هة]|استديو|سكن|دور للايجار/
const vehicle=/سيار[ةه]|سيارات|كامري|كورولا|لكزس|سوناتا|النترا|يارس|تاهو|تويوتا|فورد|مرسيدس/
export function subject(input:string){
  const s=normalize(input)
  if(/سطح[هة]|ونش|سيارتي (?:تعطل|خرب|عطل|ما تشتغل)|تعطلت سيار|مكيف سيار/.test(s))return
  return housing.test(s)?'home':vehicle.test(s)?'vehicle':undefined
}

type Item={title:string;price:number;url:string;rooms?:number}
// Manually inspected examples. Never treat these as verified availability.
const flats:Item[]=[
  {title:'الحمراء، غرفتان، 120 م²',price:18000,rooms:2,url:'https://sa.aqar.fm/شقق-للإيجار/الجبيل/حي-مخطط-الدخل-المحدود/شارع-الحمراء-873-حي-الحمراء-مدينة-الجبيل-المنطقة-الشرقية-6845486'},
  {title:'الحمراء، 3 غرف، 200 م²',price:34000,rooms:3,url:'https://sa.aqar.fm/شقق-للإيجار/الجبيل/حي-ج17/شارع-الحمراء-911-حي-الحمراء-الجبيل-الجبيل-6983587'},
  {title:'البحر، 4 غرف، 195 م²',price:35000,rooms:4,url:'https://sa.aqar.fm/شقق-للإيجار/الجبيل/حي-ج17/شارع-البحر-793-حي-البحر-مدينة-الجبيل-المنطقة-الشرقية-7002475'}
]
const cars:Item[]=[
  {title:'كامري SE موديل 2023، ممشى 64,955 كم',price:80500,url:'https://syarah.com/cardetail/toyota-camry-used-327675'},
  {title:'كامري LE موديل 2023، ممشى 95,415 كم',price:83700,url:'https://syarah.com/cardetail/toyota-camry-used-327692'}
]

function examples(n:Need){
  const q=normalize(n.query)
  const yearly=n.kind==='home'&&/شق[هة]|شقق/.test(q)&&n.intent==='rent'&&n.city==='الجبيل'&&!/شهري|مفروش|يومي/.test(q)
  const car=n.kind==='vehicle'&&n.intent==='buy'&&/كامري/.test(q)&&!/(?:جديد|وكالة)/.test(q)&&(!/20\d\d/.test(q)||/2023/.test(q))
  const items=(yearly?flats:car?cars:[]).filter(i=>(n.limit==null||i.price<=n.limit)&&(!n.rooms||n.rooms===i.rooms))
  if(!items.length)return
  const lines=items.map(i=>i.title+' · '+i.price.toLocaleString('en-US')+' ريال'+(yearly?' سنويًا':'')+'\n'+i.url)
  return 'أمثلة من إعلانات '+(yearly?'عقار':'سيارة')+' محفوظة وقت الاختبار. ما تحقّقت الآن من التوفر أو مطابقة كل شروطك.\n'+lines.join('\n')
}

export function publicQuery(n:Need){
  return hideContact(n.query).replace(/(?:ميزانيت[يهي]|حدي|سقفي|بحدود|ما يتعدى|اقل من|تحت|بحد اقصى)\s*[:=]?\s*[\d.,٬]+\s*(?:الف|ريال|آلاف)?/g,' ').replace(/\s+/g,' ').trim().slice(0,300)
}
export function answer(n:Need){
  const query=publicQuery(n)
  const links='https://www.google.com/search?q='+encodeURIComponent(query)
  const hits=examples(n)
  return (hits||'ما عندي نتائج موثّقة مطابقة الآن. جهزت لك رابط بحث حسب وصفك.')+'\n'+links+'\nما تواصلت مع أي جهة.'
}
export function collect(raw:string,prior?:Need):{need?:Need;reply:string}{
  const input=normalize(hideContact(raw)).replace(/^[،. ]+|[،. ]+$/g,'')
  if(!input||/^(هلا|السلام عليكم|مرحبا|اهلين|سلام|صباح الخير|ابي|ابغى|وش تسوي|احتاج|نعم|تمام)$/.test(input))
    return {need:prior,reply:'حيّاك، وش تبي أدور لك عليه؟'}
  const kind=subject(input)??prior?.kind??'open'
  const same=prior?.kind===kind?prior:undefined
  const n:Need={...same,kind,query:[same?.query,input].filter(Boolean).join(' ').slice(-400),ready:false,answered:false}
  n.city=area(input)??same?.city
  if(/ايجار|للاجار|استاجر|تاجير|شهري|سنوي|للايجار|يومي/.test(input))n.intent='rent'
  else if(/شراء|اشتري|تمليك|للبيع|مستعمل|جديد[هة]/.test(input))n.intent='buy'
  const price=input.replace(/[,٬](?=\d{3})/g,'').match(/(\d+(?:\.\d+)?)\s*(الف|الاف|ريال)|(?:حدي|تحت|ميزانيتي|بحدود|اقل من)\s*(\d+)/)
  if(price)n.limit=Number(price[1]??price[3])*(price[2]?.startsWith('ال')?1000:1)
  const count=input.match(/(\d+)\s*غرف/)
  if(count)n.rooms=Number(count[1])
  else if(/غرفتين|غرفتان/.test(input))n.rooms=2
  if(kind==='home'&&!n.intent)return {need:n,reply:n.city?'تبيها إيجار أو تمليك؟':'في أي مدينة؟ وتبيها إيجار أو تمليك؟'}
  if(kind==='vehicle'&&!n.intent)return {need:n,reply:'تبي تشتري أو تستأجر؟ وإذا ببالك موديل أو ميزانية اكتبها معي.'}
  if(!n.city&&kind==='home'||!n.city&&kind==='vehicle'&&n.intent==='rent')return {need:n,reply:'في أي مدينة أدور لك؟'}
  if(kind==='open'&&!n.city&&!same&&!/اونلاين|انترنت|عن بعد|الكتروني/.test(input))
    return {need:n,reply:'وين تبيه؟ اكتب المدينة أو قل لي إذا يناسبك أونلاين.'}
  n.ready=true;n.answered=true
  return {need:n,reply:answer(n)}
}
