import { NextResponse } from "next/server";
import { requireCurrentUser } from "@/lib/auth";
import { SUBMISSION_UUID } from "@/lib/submissionRecords";
import { previewVisualCase } from "@/server/services/visualCasePreview";
import { BrowserWorkerQueueError } from "@/server/services/browserWorkerQueueService";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"no-store, private"};

export async function GET(request:Request,{params}:{params:{id:string}}){
  const {context,response}=await requireCurrentUser(["admin","manager"]);
  if(response)return response;
  const search=new URL(request.url).searchParams;
  const after=search.get("after");
  if(!SUBMISSION_UUID.test(params.id) || [...search.keys()].some(k=>k!=="after") ||
    (after!==null && (search.getAll("after").length!==1 || !SUBMISSION_UUID.test(after)))){
    return NextResponse.json({error:"Invalid portal case or cursor."},{status:400,headers});
  }
  try{
    return NextResponse.json(await previewVisualCase(params.id,context.user.id,after??undefined),{headers});
  }catch(error){
    return NextResponse.json({error:"This retry preview is unavailable."},
      {status:error instanceof BrowserWorkerQueueError?error.status:503,headers});
  }
}
