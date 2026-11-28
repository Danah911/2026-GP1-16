// Digitized from the user-supplied CDR United States/English worksheet, pages 1–9.
// Copyright 2001 Washington University in St. Louis. Original wording/options retained.
// These interview responses inform clinician judgment; they are NOT summed as CDR boxes.
const yn = ['Yes','No'];
const freq = ['Usually','Sometimes','Rarely'];
const freqDK = [...freq,"Don’t Know"];
const correct = ['Correct','Incorrect'];
const q = (id,label,options=null,hint='') => ({id,label,options,hint});
export const interviewSections = [
 {id:'im', title:'Memory · informant', page:1, questions:[
 q('im1','1. Does he/she have a problem with his/her memory or thinking?',yn),
 q('im1a','1a. If yes, is this a consistent problem (as opposed to inconsistent)?',yn),
 q('im2','2. Can he/she recall recent events?',freq),
 q('im3','3. Can he/she remember a short list of items (shopping)?',freq),
 q('im4','4. Has there been some decline in memory during the past year?',yn),
 q('im5','5. Is his/her memory impaired to such a degree that it would have interfered with his/her activities of daily life a few years ago (or pre-retirement activities)? (collateral sources opinion)',yn),
 q('im6','6. Does he/she completely forget a major event (e.g., trip, party, family wedding) within a few weeks of the event?',freq),
 q('im7','7. Does he/she forget pertinent details of the major event?',freq),
 q('im8','8. Does he/she completely forget important information of the distant past (e.g., birthdate, wedding date, place of employment)?',freq),
 q('im9w','9. Tell me about some recent event in his/her life that he/she should remember. Within 1 week:',null,'For later testing, obtain location, time of day, participants, duration, when it ended and how the subject or others got there.'),
 q('im9m','Within 1 month:'),q('im10','10. When was he/she born?'),q('im11','11. Where was he/she born?'),
 q('im12','12. What was the last school he/she attended?',null,'Name, place and grade.'),
 q('im13','13. What was his/her main occupation/job (or spouse’s job if subject was not employed)?'),
 q('im14','14. What was his/her last major job (or spouse’s job if subject was not employed)?'),
 q('im15','15. When did he/she (or spouse) retire and why?') ]},
 {id:'io',title:'Orientation · informant',page:2,questions:[
 ...['Date of the Month?','Month?','Year?','Day of the Week?'].map((t,i)=>q('io'+(i+1),(i+1)+'. How often does he/she know the exact '+t,freqDK)),
 q('io5','5. Does he/she have difficulty with time relationships (when events happened in relation to each other)?',freqDK),
 q('io6','6. Can he/she find his/her way about familiar streets?',freqDK),
 q('io7','7. How often does he/she know how to get from one place to another outside his/her neighborhood?',freqDK),
 q('io8','8. How often can he/she find his/her way about indoors?',freqDK)]},
 {id:'ij',title:'Judgment and problem solving · informant',page:3,questions:[
 q('ij1','1. In general, if you had to rate his/her abilities to solve problems at the present time, would you consider them:',['As good as they have ever been','Good, but not as good as before','Fair','Poor','No ability at all']),
 q('ij2','2. Rate his/her ability to cope with small sums of money (e.g., make change, leave a small tip):',['No loss','Some loss','Severe loss']),
 q('ij3','3. Rate his/her ability to handle complicated financial or business transactions (e.g., balance check-book, pay bills):',['No loss','Some loss','Severe loss']),
 q('ij4','4. Can he/she handle a household emergency (e.g., plumbing leak, small fire)?',['As well as before','Worse than before because of trouble thinking','Worse than before, another reason']),
 q('ij4why','If another reason, why?'),
 q('ij5','5. Can he/she understand situations or explanations?',freqDK),
 q('ij6','6. Does he/she behave appropriately [i.e., in his/her usual (premorbid) manner] in social situations and interactions with other people?',freqDK,'This item rates behavior, not appearance.')]},
 {id:'ic',title:'Community affairs · informant',page:4,questions:[
 q('ic1','1. Is the subject still working?',['Yes','No','N/A'],'If not applicable, proceed to item 4. If yes, proceed to item 3. If no, proceed to item 2.'),
 q('ic2','2. Did memory or thinking problems contribute to the subject’s decision to retire?',['Yes','No','D/K'],'Question 4 is next.'),
 q('ic3','3. Does the subject have significant difficulty in his/her job because of problems with memory or thinking?',['Rarely or Never','Sometimes','Usually','Don’t Know']),
 q('ic4','4. Did he/she ever drive a car?',yn),q('ic4now','Does the subject drive a car now?',yn),q('ic4why','If no, is this because of memory or thinking problems?',yn),
 q('ic5','5. If he/she is still driving, are there problems or risks because of poor thinking?',yn),
 q('ic6','6. Is he/she able to independently shop for needs?',['Rarely or Never','Sometimes','Usually','Don’t Know'],'Rarely/never: needs to be accompanied on any shopping trip. Sometimes: shops for limited items; buys duplicates or forgets needed items. Add notes to clarify functioning.'),
 q('ic7','7. Is he/she able to independently carry out activities outside the home?',['Rarely or Never','Sometimes','Usually','Don’t Know'],'Rarely/never: generally unable without help. Sometimes: limited/routine participation, e.g., meetings or trips to beauty parlor. Usually: meaningful participation, e.g., voting.'),
 q('ic8','8. Is he/she taken to social functions outside a family home?',yn),q('ic8why','If no, why not?'),
 q('ic9','9. Would a casual observer of the subject’s behavior think the subject was ill?',yn),
 q('ic10','10. If in nursing home, does he/she participate well in social functions (thinking)?',yn),
 q('icnotes','Additional community affairs information',null,'If information is insufficient, probe further. Examples: church, visiting family/friends, political activities, professional groups, clubs, service organizations and educational programs.')]},
 {id:'ih',title:'Home and hobbies · informant',page:5,questions:[
 q('ih1a','1a. What changes have occurred in his/her abilities to perform household chores?'),q('ih1b','1b. What can he/she still do well?'),
 q('ih2a','2a. What changes have occurred in his/her abilities to perform hobbies?'),q('ih2b','2b. What can he/she still do well?'),
 q('ih3','3. If in nursing home, what can he/she no longer do well (H and H)?'),
 q('ih4','4. Ability to perform household tasks (Everyday Activities — Blessed)',['0 — No loss','0.5','1 — Severe loss']),q('ih4why','Please describe:'),
 q('ih5','5. Is he/she able to perform household chores at the level of:',['No meaningful function','Functions in limited activities only','Functions independently in some activities','Functions in usual activities but not at usual level','Normal function in usual activities'],'Clinician selects one; informant does not need to be asked directly. No meaningful function: simple activities only with much supervision. Limited: some supervision washing dishes/setting table. Independent in some: operates appliances/prepares simple meals.'),
 q('ihnotes','Additional home and hobbies information',null,'Probe further if needed. Household tasks: cooking, laundry, cleaning, shopping, garbage, yard work, maintenance/repair. Hobbies: sewing, painting, crafts, reading, entertaining, photography, gardening, theater, woodworking and sports.')]},
 {id:'ip',title:'Personal care · informant',page:6,questions:[
 q('ipA','A. Dressing (Blessed)',['0 — Unaided','1 — Occasionally misplaced buttons, etc.','2 — Wrong sequence; commonly forgotten items','3 — Unable to dress']),
 q('ipB','B. Washing, grooming',['0 — Unaided','1 — Needs prompting','2 — Sometimes needs help','3 — Always or nearly always needs help']),
 q('ipC','C. Eating habits',['0 — Cleanly; proper utensils','1 — Messily; spoon','2 — Simple solids','3 — Has to be fed completely']),
 q('ipD','D. Sphincter control (Blessed)',['0 — Normal complete control','1 — Occasionally wets bed','2 — Frequently wets bed','3 — Doubly incontinent'])],
 instruction:'Estimate mental ability in each area. A personal-care box-score of 1 can be considered for decline from previous ability even without prompting.'},
 {id:'sm',title:'Memory · patient',page:7,questions:[
 q('sm1','1. Do you have problems with memory or thinking?',yn),
 q('sm2w','2. A few moments ago your (spouse, etc.) told me a few recent experiences you had. Will you tell me something about those? Within 1 week:',null,'Prompt for location, time, participants, duration, when it ended and how people got there.'),
 q('sm2wr','Within 1 week — rating',['1.0 — Largely correct','0.5','0.0 — Largely incorrect']),
 q('sm2m','Within 1 month:'),q('sm2mr','Within 1 month — rating',['1.0 — Largely correct','0.5','0.0 — Largely incorrect']),
 q('sm3a','3. Name and address — trial 1', ['John','Brown','42','Market Street','Chicago'],'Say: “I will give you a name and address to remember for a few minutes. Repeat this name and address after me.” Select the elements repeated correctly. Repeat until correct, maximum three trials.'),
 q('sm3b','Name and address — trial 2',['John','Brown','42','Market Street','Chicago']),
 q('sm3c','Name and address — trial 3',['John','Brown','42','Market Street','Chicago']),
 q('sm4','4. When were you born?'),q('sm5','5. Where were you born?'),
 q('sm6','6. What was the last school you attended?',null,'Name, place and grade.'),
 q('sm7','7. What was your main occupation job (or spouse if not employed)?'),q('sm8','8. What was your last major job (or spouse if not employed)?'),
 q('sm9','9. When did you (or spouse) retire and why?'),
 q('sm10','10. Repeat the name and address I asked you to remember:', ['John','Brown','42','Market Street','Chicago'],'Select the elements recalled correctly; do not prompt with the answer.') ]},
 {id:'so',title:'Orientation · patient',page:8,instruction:'Record the patient’s answer verbatim, then mark correct or incorrect.',questions:
 ['What is the date today?','What day of the week is it?','What is the month?','What is the year?','What is the name of this place?','What town or city are we in?','What time is it?','Does the subject know who the informant is (in your judgment)?'].flatMap((t,i)=>[q('so'+(i+1),(i+1)+'. '+t),q('so'+(i+1)+'r','Rating',correct)])},
 {id:'sj',title:'Judgment and problem solving · patient',page:9,instruction:'If the initial response does not merit grade 0, probe for the patient’s best understanding. Select the nearest response.',questions:[
 q('sj1','1. How are turnip and cauliflower alike?',null,'Example first: How are a pencil and pen alike? (writing instruments).'),
 q('sj1r','Rating',['0 — Vegetables','1 — Edible foods, living things, can be cooked, etc.','2 — Not pertinent; differences; buy them']),
 q('sj2','2. How are desk and bookcase alike?'),q('sj2r','Rating',['0 — Furniture, office furniture; both hold books','1 — Wooden, legs','2 — Not pertinent; differences']),
 q('sj3','3. What is the difference between lie and mistake?',null,'Example first: What is the difference between sugar and vinegar? (sweet vs. sour).'),
 q('sj3r','Rating',['0 — One deliberate, one unintentional','1 — One bad, other good; or explains only one','2 — Anything else; similarities']),
 q('sj4','4. What is the difference between river and canal?'),q('sj4r','Rating',['0 — Natural / artificial','2 — Anything else']),
 q('sj5','5. How many nickels in a dollar?'),q('sj5r','Rating',correct),
 q('sj6','6. How many quarters in $6.75?'),q('sj6r','Rating',correct),
 q('sj7','7. Subtract 3 from 20 and keep subtracting 3 from each new number all the way down.'),q('sj7r','Rating',correct),
 q('sj8','8. Upon arriving in a strange city, how would you locate a friend that you wished to see?'),
 q('sj8r','Rating',['0 — Telephone book, city directory, Internet search, call mutual friend','1 — Call police or operator','2 — No clear response']),
 q('sj9','9. Subject’s assessment of disability and station in life and understanding of why he/she is present at the examination:',['Good Insight','Partial Insight','Little Insight']) ]}
];
export const interviewFields = interviewSections.flatMap(s=>s.questions);
for (const field of interviewFields) if (['sm3a','sm3b','sm3c','sm10'].includes(field.id)) { field.multiple = true; field.options.push('No elements correct', 'Not administered'); }
const PREFIX = '[REPLICA-CDR-INTERVIEW-v1]\n';
export function unpackNotes(raw) {
  if (typeof raw === 'string' && raw.startsWith(PREFIX)) {
    try { const obj=JSON.parse(raw.slice(PREFIX.length)); if(obj && typeof obj.notes==='string' && obj.answers && typeof obj.answers==='object' && !Array.isArray(obj.answers)) return obj; } catch {}
  }
  return {notes:raw || '',answers:null};
}
export function packNotes(form) {
  const fail = msg => {throw Object.assign(new Error(msg),{status:400});};
  let answers = {};
  if (form.get('interview_json')) {
    try {answers=JSON.parse(form.get('interview_json'));} catch {fail('The saved interview could not be read. Reload the assessment.');}
    if(!answers || typeof answers!=='object' || Array.isArray(answers)) fail('Invalid interview responses.');
  }
  for(const f of interviewFields) if(form.has('interview_'+f.id)) {
    const values=form.getAll('interview_'+f.id).filter(Boolean);
    answers[f.id]=f.multiple ? values : values[0] || '';
  }
  const clean={};
  for(const f of interviewFields) {
    const v=answers[f.id]; if(v===undefined || v==='' || Array.isArray(v)&&!v.length) continue;
    if(f.multiple) {if(!Array.isArray(v)||v.some(x=>!f.options.includes(x))) fail('Check the response for '+f.label); if(v.length>1 && v.some(x=>['No elements correct','Not administered'].includes(x))) fail('Choose recalled elements or a single no-recall/not-administered response.'); clean[f.id]=[...new Set(v)];}
    else {if(typeof v!=='string'||v.length>500||f.options&&!f.options.includes(v)) fail('Check the response for '+f.label);clean[f.id]=v;}
  }
  const notes=String(form.get('notes') || '').trim();
  const packed=Object.keys(clean).length ? PREFIX+JSON.stringify({notes,answers:clean}) : notes;
  if(packed.length>8000) fail('The interview and notes exceed the record limit. Shorten free-text answers before saving; nothing has been saved.');
  return packed || null;
}
export function interviewText(raw) {
  const {notes,answers}=unpackNotes(raw);
  if(!answers) return notes;
  return [notes,'CDR interview (Washington University, 2001)',...interviewSections.flatMap(s=>[
    s.title,...s.questions.filter(q=>answers[q.id]!==undefined).map(q=>q.label+' '+(Array.isArray(answers[q.id])?answers[q.id].join(', '):answers[q.id]))
  ])].filter(Boolean).join('\n');
}
