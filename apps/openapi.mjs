import {operations} from './web/operations.mjs';
import {formats} from './web/formats.mjs';
import {schemas,responseSchema} from './cloud/responses.mjs';

const json=schema=>({'application/json':{schema}});
const exportResponse={
  description:'Download one page. For another, send X-Next-Cursor as cursor in the same request body.',
  headers:{
    'X-Revision':{schema:{type:'integer'},description:'Source library revision.'},
    'X-Record-Count':{schema:{type:'integer'},description:'Videos in this response.'},
    'X-Next-Cursor':{schema:{type:'string'},description:'Omitted after the last page.'}
  },
  content:Object.fromEntries(Object.entries(formats).filter(([name])=>name!=='zip').map(([name,[,mime]])=>
    [mime,{schema:name==='json'?{type:'array',items:{$ref:'#/components/schemas/Video'}}:{type:'string'}}]))
};
const errors=Object.fromEntries(Object.entries({
  400:'Invalid arguments, caption selection or date range.',401:'Invalid, expired or revoked access.',
  403:'Missing permission or unsupported origin.',404:'No such record, request or route.',
  409:'Stale cursor, pending publication or idempotency conflict.',413:'Request too large.',
  429:'Rate or queue limit reached.',503:'Temporarily unavailable.'
}).map(([status,description])=>[status,{description,content:json({$ref:'#/components/schemas/Error'})}]));
export function openAPI(origin) {
  const paths={};
  for (const op of operations) {
    const parameters=[],properties={},required=[];
    for (const [name,schema] of Object.entries(op.schema.properties)) {
      const path=op.path.includes('{'+name+'}');
      const needed=op.schema.required.includes(name);
      if (path||op.method==='GET') parameters.push({name,in:path?'path':'query',schema,required:needed,
        ...(schema.type==='array'?{style:'form',explode:false}:{})});
      else {properties[name]=schema;if (needed) required.push(name);}
    }
    const success=op.name==='export_content'?exportResponse:{
      description:op.write?'Queued for owner review. Check the request ID before reporting a change.':'Success',
      content:json(responseSchema(op,true))
    };
    const spec={operationId:op.name,summary:op.description,tags:[op.write?'Proposals':op.scope.split(':')[0]],
      'x-watchlater-scope':op.scope,parameters,responses:{[op.write?'202':'200']:success,...errors}};
    if (op.method!=='GET') spec.requestBody={required:true,
      content:json({type:'object',properties,required,additionalProperties:false})};
    (paths[op.path]??={})[op.method.toLowerCase()]=spec;
  }
  return {openapi:'3.1.0',info:{title:'Watchlater',version:'1.1.0',
    description:'Use a scoped agent key. Omitted content stays private. Follow next cursors until null. A write proposes a change for owner review.'},
    externalDocs:{url:origin+'/agents.html'},servers:[{url:origin}],
    components:{schemas,securitySchemes:{bearer:{type:'http',scheme:'bearer',bearerFormat:'Watchlater agent key'}}},
    security:[{bearer:[]}],paths};
}
