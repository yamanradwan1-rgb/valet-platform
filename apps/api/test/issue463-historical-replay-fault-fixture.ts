// Issue #463: deterministic SQL interruption simulator for a disposable-only
// adapter. This is NOT PostgreSQL evidence, authority, or a deployed provider.
import type { Client } from "pg";
import type { HistoricalCommittedErasure } from
  "../src/modules/guest-access/rating-disposition-ledger-restore-history";

export type Fault =
  | "AFTER_CHILD" | "BEFORE_COMMIT" | "COMMIT_ACK_LOST"
  | "ROLLBACK_LOST" | "AFTER_COMMIT_QUARANTINE" | "AFTER_LOCK"
  | "WRONG_P_ROLE";
interface Child {
  state: "PRESENT" | "HELD" | "ERASED";
  erased_at: Date | null;
  hold_case_id: string | null;
  erase_pending: boolean;
}
interface Command {
  approval_id: string; organization_id: string; location_id: string;
  visit_id: string; case_id: string; action: string;
  approved_by: string; approved_at: Date; valid_until: Date;
  completed_at: Date | null; executed_by: string | null;
  outcome: string | null;
}
const M = "issue463_p7_migrator";
const P = "vaylet_rating_feedback_privacy_owner";

function clone<T>(row:T):T {
  if (row instanceof Date) return new Date(row) as T;
  if (Array.isArray(row)) return row.map(clone) as T;
  if (row && typeof row === "object") return Object.fromEntries(
    Object.entries(row).map(([key,value])=>[key,clone(value)])) as T;
  return row;
}

export class SimulatedQuarantineTransaction {
  private stored: { command: Command | null; child: Child | null };
  private staged: typeof this.stored | null = null;
  private currentRole = M;
  fault: Fault | null = null;
  closed = false;
  attempts = 0;
  quarantineChecks = 0;
  readonly queries: string[] = [];
  readonly visit: { id:string; organization_id:string;location_id:string;
    completed_at:Date };
  constructor(readonly committed:HistoricalCommittedErasure) {
    this.stored = {
      command: {
        approval_id:committed.approvalId,organization_id:committed.organizationId,
        location_id:committed.locationId,visit_id:committed.visitId,
        case_id:committed.caseId,action:committed.action,
        approved_by:committed.approvedBy,
        approved_at:new Date(committed.approvedAt),
        valid_until:new Date(committed.validUntil),
        completed_at:null,executed_by:null,outcome:null,
      },
      child: {state:"PRESENT",erased_at:null,hold_case_id:null,erase_pending:false},
    };
    this.visit = {id:committed.visitId,
      organization_id:committed.organizationId,location_id:committed.locationId,
      completed_at:new Date(Date.parse(committed.approvedAt)-1000)};
  }
  get command() {return this.stored.command;}
  get child() {return this.stored.child;}
  get inTransaction() {return this.staged !== null;}
  get client() {return this as unknown as Client;}
  async assertQuarantined() {
    this.quarantineChecks++;
    if(this.fault==="AFTER_COMMIT_QUARANTINE" &&
       this.quarantineChecks===2) throw Error("quarantine lost");
    if(this.closed) throw Error("quarantine client closed");
  }
  get sqlWrites() {return this.queries.filter(query=>query.startsWith("UPDATE ")).length;}
  mutateCommand(fn:(command:Command)=>void) { if(this.stored.command) fn(this.stored.command); }
  mutateChild(fn:(child:Child)=>void) {if(this.stored.child) fn(this.stored.child);}
  removeCommand() {this.stored.command=null;}
  removeChild() {this.stored.child=null;}
  async end() {this.closed=true;}
  async query(sql:string,params:readonly unknown[]=[]):Promise<{
    rows:Record<string,unknown>[];rowCount:number;
  }> {
    if(this.closed) throw Error("SQL client closed");
    const stmt=sql.trim().replace(/\s+/g," ");
    this.queries.push(stmt);
    const rows=(...items:object[])=>({
      rows:items as Record<string,unknown>[],rowCount:items.length,
    });
    if(stmt.startsWith("SELECT session_user AS login,current_user AS role")) {
      return rows(stmt.includes("clock_timestamp() AS now")
        ? {login:M,role:this.currentRole,now:new Date()}
        : {login:M,role:this.currentRole});
    }
    if(stmt.startsWith("BEGIN ISOLATION LEVEL READ COMMITTED")) {
      if(this.staged) throw Error("overlapping SQL transaction");
      this.currentRole=M;
      this.staged=clone(this.stored);
      return rows();
    }
    if(stmt.startsWith("SET LOCAL lock_timeout") ||
       stmt.startsWith("SET LOCAL statement_timeout")) return rows();
    if(stmt==="SET LOCAL ROLE "+P) {
      if(!this.staged) throw Error("role outside transaction");
      this.currentRole=this.fault==="WRONG_P_ROLE"?"unsafe":P;
      return rows();
    }
    if(stmt==="ROLLBACK") {
      if(this.fault==="ROLLBACK_LOST") throw Error("rollback lost");
      this.staged=null;this.currentRole=M;
      return rows();
    }
    if(stmt==="COMMIT") {
      if(!this.staged) throw Error("commit outside transaction");
      if(this.fault==="BEFORE_COMMIT") throw Error("commit failed before commit");
      this.stored=this.staged;this.staged=null;this.currentRole=M;
      if(this.fault==="COMMIT_ACK_LOST") throw Error("commit response lost");
      return rows();
    }
    const state=this.staged;
    if(!state) throw Error("nontransactional SQL access");
    if(stmt.includes("FROM public.guest_rating_comment_privacy_commands") &&
       stmt.includes("FOR UPDATE NOWAIT")) {
      if(this.currentRole!==M) throw Error("approval inspection not M");
      if(!stmt.includes("organization_id=$2") ||
         !stmt.includes("location_id=$3") ||
         !stmt.includes("visit_id=$4") ||
         !stmt.includes("case_id=$5")) throw Error("unscoped approval lookup");
      const c=state.command;
      return c && [c.approval_id,c.organization_id,c.location_id,
        c.visit_id,c.case_id].every((x,i)=>x===params[i])
        ? rows(clone(c)) : rows();
    }
    if(stmt.includes("FROM public.valet_sessions") &&
       stmt.includes("FOR UPDATE NOWAIT")) {
      if(this.currentRole!==P) throw Error("visit not locked by P");
      if(this.fault==="AFTER_LOCK") throw Error("row lock timeout");
      return [this.visit.id,this.visit.organization_id,
        this.visit.location_id].every((x,i)=>x===params[i])
        ? rows({id:this.visit.id,completed_at:clone(this.visit.completed_at)}) : rows();
    }
    if(stmt.includes("FROM public.guest_rating_comments") &&
       stmt.includes("FOR UPDATE NOWAIT")) {
      if(this.currentRole!==P) throw Error("child not locked by P");
      return state.child && [this.visit.id,this.visit.organization_id,
        this.visit.location_id].every((x,i)=>x===params[i])
        ? rows(clone(state.child)) : rows();
    }
    if(stmt.startsWith("UPDATE public.guest_rating_comments")) {
      if(this.currentRole!==P) throw Error("child write not P");
      if(!stmt.includes("SET state='ERASED',comment_text=NULL") ||
         !stmt.includes("WHERE valet_session_id=$2") ||
         !stmt.includes("organization_id=$3") ||
         !stmt.includes("location_id=$4"))
        throw Error("unscoped child tombstone");
      if(!state.child || state.child.state!=="PRESENT") return rows();
      if([this.visit.id,this.visit.organization_id,this.visit.location_id]
        .some((v,i)=>v!==params[i+1])) return rows();
      state.child.state="ERASED";
      state.child.erased_at=new Date(params[0] as string);
      state.child.hold_case_id=null;state.child.erase_pending=false;
      this.attempts++;
      return {rows:[],rowCount:1};
    }
    if(stmt.startsWith("UPDATE public.guest_rating_comment_privacy_commands")) {
      if(this.currentRole!==P) throw Error("receipt write not P");
      if(!stmt.includes("WHERE approval_id=$3") ||
         !stmt.includes("organization_id=$4") ||
         !stmt.includes("location_id=$5") ||
         !stmt.includes("visit_id=$6") ||
         !stmt.includes("case_id=$7") ||
         !stmt.includes("completed_at IS NULL") ||
         !stmt.includes("outcome IS NULL"))
        throw Error("unscoped or replaying mutable SQL receipt");
      if(this.fault==="AFTER_CHILD") throw Error("executor crashed after child update");
      const c=state.command;
      if(!c || c.completed_at || c.executed_by || c.outcome) return rows();
      if([c.approval_id,c.organization_id,c.location_id,
        c.visit_id,c.case_id].some((v,i)=>v!==params[i+2])) return rows();
      c.completed_at=new Date(params[0] as string);
      c.executed_by=params[1] as string;c.outcome="ERASED";
      return {rows:[],rowCount:1};
    }
    throw Error("Unexpected recovery SQL: "+stmt.slice(0,90));
  }
}
