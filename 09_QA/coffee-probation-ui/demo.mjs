import { mountProbation } from './probation.mjs';

const localDate=(offset=0)=> {
  const d=new Date(Date.now()+offset*864e5);
  const s=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d);
  return ['year','month','day'].map(key=>s.find(p=>p.type===key).value).join('-');
};
const branches=[1,2,3,4].map(i=>({id:'cn'+i,name:'Chi nhánh '+i}));
const people=[
  {id:'hire',name:'Minh · Nhân viên mẫu',branch_id:'cn1'}, {id:'mentor',name:'An · Người kèm mẫu',branch_id:'cn1'},
  {id:'new',name:'Nam · Nhân viên mẫu',branch_id:'cn1'}, {id:'second',name:'Vy · Nhân viên mẫu',branch_id:'cn2'},
  {id:'mentor2',name:'Hà · Người kèm mẫu',branch_id:'cn2'}
];
const templates=[{id:'counter',name:'Thu ngân · Ca đầu',tasks:[{id:'opening',title:'Mở ca và kiểm tra quầy'},{id:'order',title:'Lên một đơn mẫu'},{id:'handover',title:'Bàn giao ca theo checklist'}]}];
const cases=[
  {id:'a',branch_id:'cn1',hire_id:'hire',hire_name:people[0].name,mentor_id:'mentor',mentor_name:people[1].name,review_on:localDate(2),state:'ACTIVE',tasks:templates[0].tasks.map((t,i)=>({...t,state:i===0?'ACCEPTED':i===1?'READY':'TODO'}))},
  {id:'b',branch_id:'cn2',hire_id:'second',hire_name:people[3].name,mentor_id:'mentor2',mentor_name:people[4].name,review_on:localDate(-1),state:'RECOMMENDED',tasks:templates[0].tasks.map(t=>({...t,state:'ACCEPTED'})),recommendation:{outcome:'PASS',note:'Đã thực hành đủ các bước mở ca và bàn giao.'}}
];
const audit=new Map();
const log=(id,actor_id,operation)=>{const events=audit.get(id)||[];events.unshift({id:id+'-'+String(events.length+1),actor_id,operation,happened_at:new Date().toISOString()});audit.set(id,events);};
const roles={owner:'OWNER',manager:'STORE_MANAGER',hire:'STAFF',mentor:'STAFF'};
function perCase(caseRow, actor) {
  const hire=actor===caseRow.hire_id;
  const mentor=actor===caseRow.mentor_id;
  const manager=actor==='manager'&&caseRow.branch_id==='cn1';
  const owner=actor==='owner';
  return {ready:hire&&caseRow.state==='ACTIVE',review_task:!hire&&(manager||mentor)&&caseRow.state==='ACTIVE',
    recommend:manager&&caseRow.state==='ACTIVE',decide:owner&&caseRow.state==='RECOMMENDED'};
}
function fakeRPC(actor) {
  return async function(op,p={}) {
    const role=roles[actor];
    const canRead=c=>actor==='owner'||(actor==='manager'&&c.branch_id==='cn1')||actor===c.hire_id||(actor===c.mentor_id&&c.state!=='DECIDED');
    if(op==='READ') return {role,actor_id:actor,
      branches:branches.filter(b=>actor==='owner'||b.id==='cn1'),
      people:role==='STORE_MANAGER'?people.filter(x=>x.branch_id==='cn1'):[],
      templates:role==='STORE_MANAGER'?templates:[],
      cases:cases.filter(canRead).map(c=>{
        const model={...c,overdue:c.state!=='DECIDED'&&c.review_on<localDate(),can:perCase(c,actor)};
        if(role==='STAFF'){
          delete model.recommendation;
          if(c.hire_id===actor&&c.decision) model.decision={outcome:c.decision.outcome};
          else delete model.decision;
        }
        return structuredClone(model);
      })};
    const invalid=()=>{throw new Error('Không thể cập nhật từ vai này hoặc trạng thái đã thay đổi.')};
    if(op==='READ_AUDIT'){
      if(!['OWNER','STORE_MANAGER'].includes(role)||!cases.some(x=>x.id===p.case_id&&canRead(x)))invalid();
      return {case_id:p.case_id,events:structuredClone(audit.get(p.case_id)||[])};
    }
    if(op==='ASSIGN'){
      const hire=people.find(x=>x.id===p.hire_id&&x.branch_id==='cn1');
      const mentor=people.find(x=>x.id===p.mentor_id&&x.branch_id==='cn1');
      const template=templates.find(x=>x.id===p.template_id);
      if(actor!=='manager'||p.branch_id!=='cn1'||!hire||!mentor||hire.id===mentor.id||!template||!p.review_on||p.review_on<localDate()||p.review_on>localDate(365)||cases.some(c=>c.hire_id===hire.id&&c.state!=='DECIDED')) invalid();
      const id='trial-'+String(cases.length+1);
      cases.push({id,branch_id:'cn1',hire_id:hire.id,hire_name:hire.name,mentor_id:mentor.id,mentor_name:mentor.name,review_on:p.review_on,state:'ACTIVE',tasks:template.tasks.map(t=>({...t,state:'TODO'}))});
      log(id,actor,op);return {case_id:id};
    }
    const c=cases.find(x=>x.id===p.case_id&&canRead(x));
    if(!c)invalid();
    const can=perCase(c,actor),task=c.tasks.find(x=>x.id===p.task_id);
    switch(op){
      case 'READY':if(!can.ready||!task||!['TODO','REWORK'].includes(task.state))invalid(); task.state='READY'; break;
      case 'REVIEW_TASK':if(!can.review_task||task?.state!=='READY'||typeof p.accepted!=='boolean')invalid(); task.state=p.accepted?'ACCEPTED':'REWORK'; break;
      case 'RECOMMEND':
      case 'DECIDE':{
        if(!(op==='RECOMMEND'?can.recommend:can.decide)||!['PASS','EXTEND','END'].includes(p.outcome)||!p.note?.trim()||
          (p.outcome==='PASS'&&c.tasks.some(t=>t.state!=='ACCEPTED')))invalid();
        c[op==='RECOMMEND'?'recommendation':'decision']={outcome:p.outcome,note:p.note.trim()};
        c.state=op==='RECOMMEND'?'RECOMMENDED':'DECIDED'; break;
      }
      default:invalid();
    }
    log(c.id,actor,op);return {case_id:c.id};
  };
}
export function startDemo(root,picker){
  let session;
  function show(){
    session?.dispose();
    session=mountProbation(root,fakeRPC(picker.value));
  }
  picker.addEventListener('change',show);show();
}
startDemo(document.getElementById('probation-app'),document.getElementById('demo-role'));
