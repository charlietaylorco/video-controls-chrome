// Public operations have the same vocabulary in the REST API, MCP tools and
// approval screen. An agent can never submit a raw storage or runtime message.
import {allSections,externalId,validId,videoURL} from './records.mjs';
const text=(maxLength=120)=>({type:'string',minLength:1,maxLength});
const choice=values=>({type:'string',enum:values});
const list=(items,maxItems=50)=>({type:'array',items,maxItems,uniqueItems:true});
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const video={...text(11),pattern:'^[a-zA-Z0-9_-]{11}$'};
const page={cursor:{...text(60),description:'The previous page’s next value. Keep filters unchanged.'},
  limit:{type:'integer',minimum:1,maximum:100,default:25,description:'Maximum videos, or transcript lines for get_transcript.'}};
const fields={...list(choice(allSections),allSections.length),description:'Only sections you have permission to read.'};
const timing={
  start:{type:'integer',minimum:0,description:'Include cues starting at or after this many seconds.'},
  end:{type:'integer',minimum:1,description:'Exclude cues starting at or after this many seconds.'}
};
const filters={...page,query:{...text(300),description:'Case-insensitive substring of any granted section.'},
  author:{...text(300),description:'Exact channel name.'},category:text(),list:{...text(),description:'List ID.'},
  categories:{...list(text()),description:'Match any of these category keys. Use Uncategorised for an empty category.'},
  lists:{...list(text()),description:'Match membership in any of these list IDs.'},
  after:{...text(30),description:'Saved on or after this ISO 8601 date or timestamp.'},
  before:{...text(30),description:'Saved before this ISO 8601 date or timestamp.'},
  status:choice(['active','archived','queued','watched','watching','unwatched','saved','ready','failed','reader']),
  has:fields};
const key={requestKey:{...text(100),pattern:'^[A-Za-z0-9_.:-]+$',description:'Unique key for this change. Reuse only to retry exactly the same request.'}};
const names={summaries:'summary',notes:'notes',transcripts:'transcript',chats:'chat',
  lists:'lists',takeaways:'takeaways',history:'history',reader:'reader'};
export const operations=[];
function define(name,method,path,description,shape={},required=[],scope='videos:read') {
  operations.push({name,method,path,description,scope,schema:object(shape,required),write:name.startsWith('propose_')});
}
define('get_access','GET','/v1/access','Inspect available scopes, publication freshness, expiry and record count.');
define('list_videos','GET','/v1/videos','Browse video metadata with filters. Use the returned next cursor for another page.',{...filters,include:fields});
define('search_library','GET','/v1/search','Search granted titles, channels, categories, notes, summaries, transcripts and chats. Results contain a matching excerpt when available.',{...filters,include:fields},['query']);
define('search_transcripts','GET','/v1/transcripts/search','Find a phrase in captions across videos. Returns up to five exact excerpts per video with source links and timestamps where available. Use get_transcript for full context.',filters,['query'],'transcripts:read');
define('get_list_catalog','GET','/v1/lists/catalog','See list names and IDs, including empty lists. Use list_lists to read memberships.',{},[],'lists:read');
define('get_video','GET','/v1/videos/{id}','Read one video and selected sections. Defaults to all granted sections.',{id:video,include:fields},['id']);
for (const [section,label] of Object.entries(names)) {
  const extra=section==='transcripts'?{...timing,...page}:{};
  define('get_'+label,'GET','/v1/videos/{id}/'+label,'Read the '+label+' for one video.'+
    (section==='transcripts'?' Optional start and end are whole seconds. Page through timestamped lines.':''),
    {id:video,...extra},['id'],section+':read');
}
for (const [label,description,section] of [
  ['queue','List queued videos with their original positions.','lists'],
  ['lists','List memberships with video IDs.','lists'],
  ['takeaways','Read saved ideas and source links.','takeaways'],
  ['history','Read watch sessions and playback intervals.','history'],
  ['recent_saves','Read Reader saves, locations, tags and available summaries.','reader'],
  ['channels','List channels and matching videos.','videos'],
  ['categories','List video categories and matching videos.','videos']
]) define('list_'+label,'GET','/v1/'+label.replaceAll('_','-'),description+' Results are grouped per page of videos.',filters,[],section+':read');
define('export_content','POST','/v1/export','Export as Markdown, plain text, CSV, JSON, JSON Lines, WebVTT or SRT. Use start or end to export only timed captions in that range. For a time range, WebVTT or SRT, pass one video ID in ids and omit cursor and include.',
  {...filters,...timing,ids:list(video,100),include:fields,format:choice(['md','txt','csv','json','jsonl','vtt','srt'])});
define('get_request','GET','/v1/requests/{requestId}','Check whether the account owner accepted a proposed change.',
  {requestId:{...text(32),pattern:'^[a-f0-9]{32}$'}},['requestId']);
define('propose_save','POST','/v1/videos','Propose saving a YouTube URL. Does not request a paid summary.',
  {url:text(2000),title:text(500),...key},['url','requestKey'],'videos:write');
define('propose_update','PATCH','/v1/videos/{id}','Propose changing one video’s watched state, archive state or rating.',
  {id:video,watched:{type:'boolean'},archived:{type:'boolean'},rating:choice(['useful','familiar','']),...key},['id','requestKey'],'videos:write');
define('propose_note','POST','/v1/videos/{id}/notes','Propose appending text to the Scratchpad. Existing notes are preserved.',
  {id:video,text:text(5000),...key},['id','text','requestKey'],'notes:append');
define('propose_queue','POST','/v1/queue','Propose moving a video to the start or end of the queue, or removing it from the queue.',
  {id:video,position:choice(['first','last','remove']),...key},['id','position','requestKey'],'queue:write');
define('propose_membership','POST','/v1/videos/{id}/lists','Propose adding a video to a list or removing it. Find the list ID with get_list_catalog.',
  {id:video,listId:{...text(80),pattern:'^[a-zA-Z0-9_-]+$'},add:{type:'boolean'},...key},['id','listId','add','requestKey'],'lists:write');
define('propose_takeaway','POST','/v1/takeaways','Propose a takeaway for a summarised video.',
  {id:video,text:text(600),...key},['id','text','requestKey'],'takeaways:write');

export const operation=name=>operations.find(op=>op.name===name);
export const fault=(message,status=400)=>Object.assign(Error(message),{status});
function valid(value,rule) {
  if (rule.enum) return rule.enum.includes(value);
  if (rule.type==='string') return typeof value==='string' && value.trim().length>=rule.minLength &&
    value.length<=rule.maxLength && (!rule.pattern||new RegExp(rule.pattern).test(value));
  if (rule.type==='array') return Array.isArray(value)&&value.length<=rule.maxItems&&new Set(value).size===value.length&&value.every(v=>valid(v,rule.items));
  if (rule.type==='integer') return Number.isSafeInteger(value)&&value>=rule.minimum&&(!rule.maximum||value<=rule.maximum);
  return rule.type==='boolean' && typeof value==='boolean';
}
export function validate(op,params) {
  if (!op||!params||typeof params!=='object'||Array.isArray(params)) throw fault('invalid_arguments');
  const {properties,required}=op.schema;
  if (required.some(key=>!Object.hasOwn(params,key)) || Object.entries(params).some(([key,value])=>
      !Object.hasOwn(properties,key)|| !valid(value,properties[key]))) throw fault('invalid_arguments');
  if (params.id&&!validId(params.id)) throw fault('invalid_video');
  if (op.name==='propose_update' && !['watched','archived','rating'].some(k=>Object.hasOwn(params,k))) throw fault('no_change');
  if (op.name==='propose_save') {
    const id=externalId(params.url);
    if (!id) throw fault('invalid_video');
    params.url=videoURL(id);
  }
  if (params.end!==undefined && params.end<=(params.start||0)) throw fault('invalid_range');
  for(const field of ['after','before']) if (params[field]) {
    const ms=Date.parse(params[field]);
    if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(params[field])||
        !Number.isFinite(ms)||new Date(params[field].slice(0,10)).toISOString().slice(0,10)!==params[field].slice(0,10)) throw fault('invalid_date');
    params[field]=new Date(ms).toISOString();
  }
  if (params.after && params.before && params.after>=params.before) throw fault('invalid_range');
  return params;
}
export const sectionFor=name=>Object.keys(names).find(key=>'get_'+names[key]===name);
