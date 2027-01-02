// Shared JSON Schema shapes. MCP tools carry a stand-alone schema while the
// OpenAPI document references Video instead of repeating it for every route.
import {sectionFor} from '../web/operations.mjs';

const string={type:'string'},number={type:'number'},bool={type:'boolean'},integer={type:'integer'};
const time={type:'string',format:'date-time'};
const maybe=schema=>({anyOf:[schema,{type:'null'}]});
const array=items=>({type:'array',items});
const object=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const id={type:'string',pattern:'^[a-zA-Z0-9_-]{11}$'};
const url={type:'string',format:'uri'};
const reference={id,url};
const revision={revision:integer};
const page={...revision,next:{...maybe(string),description:'Reuse as cursor with the same filters until null, even after an empty page.'}};
const receipt={
  id:{type:'string',pattern:'^[a-f0-9]{32}$'},
  state:{type:'string',enum:['pending','accepted','declined']},
  created:{...integer,description:'Unix time in milliseconds.'},
  updated:{...integer,description:'Unix time in milliseconds.'}
};
const analysis=object({
  watch:string,why:string,collection:string,relevance:string,verdict:string,pitch:string,sponsor:string,angle:string,
  days:maybe(number),actions:array(string),collections:array(string),times:array(maybe(number)),
  promotion:object({label:string,reason:string,kind:string,type:string},[]),
  comparisons:array(object({kind:string,novel:string},[]))
},[]);
const membership={id:string,name:string,hidden:bool};
const session={session:string,source:string,start:maybe(time),end:maybe(time),
  parts:array(object({start:maybe(time),end:maybe(time),from:maybe(number),to:maybe(number),rate:maybe(number),finished:bool}))};
const idea={id:string,text:string,savedAt:maybe(time),done:bool,seconds:maybe(number)};
const reader={title:string,author:string,tags:array(string),location:string,status:string,savedAt:maybe(time),
  summary:string,readingProgress:maybe(number),duration:maybe(number)};
const message=object({id:string,question:string,answer:string,quote:string,plain:string,model:string,effort:string,
  mode:string,citations:{type:'object',additionalProperties:number}},[]);
const sections={
  summaries:object({text:string,analysis:maybe(analysis)},['text']),notes:string,
  transcripts:object({text:string,cues:array({type:'array',items:integer,minItems:2,maxItems:2,
    description:'UTF-16 character offset followed by playback time in seconds.'})}),
  chats:array(message),lists:object({memberships:array(object(membership,['id','name'])),queuePosition:maybe(integer)}),
  history:array(object(session)),takeaways:array(object(idea)),reader:object(reader)
};
const metadata={...reference,title:string,author:string,category:string,savedAt:maybe(time),
  publishedAt:maybe(string),duration:maybe(number),status:string,rating:string,watched:bool,archived:bool,watching:bool,
  reviewed:bool,readInstead:bool,resumeSeconds:maybe(number),resumeDuration:maybe(number),lastPlayedAt:maybe(time),
  completedAt:maybe(time),supplemental:bool};
const match=object({field:string,text:string,seconds:number,url},['field','text']);
export const schemas={
  Video:object({...metadata,...sections},['id','url']),
  SearchResult:object({...metadata,...sections,match},['id','url']),
  QueueItem:object({...metadata,position:integer},['id','url','position']),
  Error:object({error:string})
};
export function responseSchema(op,refs=false) {
  const model=name=>refs?{$ref:'#/components/schemas/'+name}:schemas[name];
  const {name}=op;
  if (name==='get_access') return object({...revision,label:string,scopes:array(string),expires:time,count:integer,
    current:bool,listRestricted:bool,changes:{type:'string',enum:['owner_review']}});
  if (name==='get_request') return object(receipt);
  if (name==='get_list_catalog') return object({...revision,items:array(object(membership))});
  if (op.write) return object({...receipt,reviewRequired:bool});
  if (name==='get_video') return object({...revision,video:maybe(model('Video'))});
  if (name==='get_transcript') return object({...page,...reference,
    lines:array(object({time:maybe(number),text:string,continued:bool},['time','text']))});
  const section=sectionFor(name);
  if (section) return object({...revision,...reference,[section]:maybe(sections[section])});
  if (name==='export_content') return object({...page,count:integer,format:string,content:string});
  const entry=fields=>object({videoId:id,url,title:string,...fields},['videoId','url']);
  const types={
    search_transcripts:object({videoId:id,title:string,url,more:bool,
      excerpts:array(object({text:string,match:string,seconds:maybe(number),url}))}),
    list_videos:model('Video'),search_library:model('SearchResult'),list_queue:model('QueueItem'),
    list_lists:object({...membership,videoIds:array(id)},['id','name','videoIds']),
    list_channels:object({name:string,videoIds:array(id)}),
    list_categories:object({name:string,videoIds:array(id)}),
    list_history:entry(session),list_takeaways:entry(idea),list_recent_saves:entry(reader)
  };
  if (!types[name]) throw Error('Missing response schema for '+name);
  return object({...page,items:array(types[name])});
}
