FDV.Engine=class {
  constructor({repo,flow,files,emit=()=>{}}){Object.assign(this,{repo,flow,files,emit});this.stopped=false;this.running=false;}
  stop(){this.stopped=true;}
  check(){if(this.stopped){const e=new Error('Paused. Resume continues this submission.');e.code='PAUSED';throw e;}}
  async checkpoint(job){job.updatedAt=Date.now();await this.repo.put([['job',job]]);this.emit(job);}
  async run(job) {
    if(this.running)throw new Error('A run is already active.');
    this.running=true;this.stopped=false;job.status='running';
    try {
      await this.checkpoint(job);await this.files.prepare(job);
      for(const p of job.prompts) {
        if(p.state==='done')continue;
        this.check();p.error=null;p.errorCode=null;
        try {
          if(!p.submission) {
            p.state='preparing';await this.checkpoint(job);
            const hint=await this.flow.prepare(p,job.agreeUploadRights);this.check();
            const baseline=await this.flow.baseline();this.check();
            p.submission={projectId:this.flow.project(),baseline,hint,documentId:this.flow.epoch||null,at:Date.now(),token:crypto.randomUUID(),ownershipVersion:1,pending:[]};
            p.state='submitted';await this.checkpoint(job);
            // From this durable boundary onward there is NEVER an automatic re-submit.
            await this.flow.generate(p);
          }
          this.flow.assertProject(p.submission.projectId);
          if(!p.batchComplete) {
            p.state='waiting';await this.checkpoint(job);
            await this.flow.awaitBatch(p,job.generationTimeoutMs,async()=>this.checkpoint(job),()=>this.check(),this.emit);
            p.batchComplete=true;await this.checkpoint(job);
          }
          // Learn aliases only from an exact owned result. Gallery counts and
          // remaining positions cannot reassign a result after remount.
          await this.flow.resumeBatch?.(p,this.repo,async()=>this.checkpoint(job),()=>this.check());
          for(let i=0;i<p.results.length;i++) {
            const result=p.results[i];this.check();this.flow.assertProject(p.submission.projectId);
            if(result.receipt){await this.files.verify(result.receipt);continue;}
            if(result.writeIntent&&await this.files.recover(result.writeIntent)) {
              result.receipt=result.writeIntent;result.writeIntent=null;
              await this.checkpoint(job);await this.repo.put([[result.cacheKey,undefined]]);continue;
            }
            result.writeIntent=null;
            result.cacheKey||=`clip:${job.id}:${p.id}:${result.id}`;
            let shot=await this.repo.get(result.cacheKey);
            if(!shot) {
              p.state='collecting';await this.checkpoint(job);
              shot=await this.flow.capture(job,p,result,async()=>this.checkpoint(job),()=>this.check());
              this.flow.validateShot?.(job,p,result,shot);
              await this.repo.put([[result.cacheKey,shot],['job',job]]);
            }
            this.flow.validateShot?.(job,p,result,shot);
            this.check();p.state='saving';await this.checkpoint(job);
            result.writeIntent=await this.files.plan(p,shot);
            await this.checkpoint(job);
            await this.files.write(result.writeIntent,shot);
            result.receipt=result.writeIntent;result.writeIntent=null;
            await this.checkpoint(job);await this.repo.put([[result.cacheKey,undefined]]);
          }
          if(!p.results.length)throw new Error('No completed videos were returned by this generation.');
          if(p.providerFailures)throw new Error(`${p.results.length} video(s) saved; ${p.providerFailures} generation(s) failed in Flow. Review this prompt before continuing.`);
          p.state='done';await this.checkpoint(job);
          if(job.prompts.some(q=>q.state!=='done'))await FDV.core.sleep(job.delayMs);
        } catch(error){p.error=String(error.message||error);p.errorCode=error.code||null;throw error;}
      }
      job.status='done';job.error=null;job.errorCode=null;
    } catch(error){job.status='paused';job.error=String(error.message||error);job.errorCode=error.code||null;}
    finally {this.running=false;try{await this.checkpoint(job);}finally{await this.flow.release?.();}}
    return job;
  }
};
if(typeof module!=='undefined')module.exports=FDV.Engine;
