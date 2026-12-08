(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.InstructorLeaveDates=api;})(typeof window==='object'?window:{},function(){
    function valid(value){if(!/^\d{4}-\d{2}-\d{2}$/.test(value || ''))return false;const date=new Date(value+'T12:00:00Z');return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;}
    function parisToday(now=new Date()){return new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);}
    function minimum(now=new Date()){
        const [year,month,day]=parisToday(now).split('-').map(Number),target=new Date(Date.UTC(year,month+1,1));
        const last=new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate();
        target.setUTCDate(Math.min(day,last));return target.toISOString().slice(0,10);
    }
    function error(start,end,now=new Date()){if(!valid(start)||!valid(end)||end<start)return 'INVALID_LEAVE_DATES';if(start<minimum(now))return 'LEAVE_NOTICE_REQUIRED';return '';}
    return {valid,parisToday,minimum,error};
});
