(function(root){
    'use strict';
    const doc=root.document;
    let pageController=null, profileController=null;
    const admin=()=>['admin'].includes(root.authSession?.getCachedUser?.()?.app_role || root.authSession?.getCachedUser?.()?.role || root.authenticatedUser?.role);
    async function init(){
        const host=doc.getElementById('adminStudentMessages');
        if(pageController)return;
        const params=new URLSearchParams(root.location.search);
        const studentId=params.get('student');
        if(!host && !(doc.getElementById('studentDetailsModal') && /^[1-9][0-9]*$/.test(studentId || '')))return;
        const user=await root.pageAuthGuard?.requireInitialRole(['admin']);
        if(!user || !admin() || pageController)return;
        if(!host){await root.displayStudentDetails?.({id:studentId});return;}
        if(!host.isConnected)return;
        pageController=root.BreteuilLessonMessaging.mount(host,{
            actorRole:'admin',searchable:true,
            peerId:studentId && /^[1-9][0-9]*$/.test(studentId)?'s:'+studentId:undefined,
            conversationId:params.get('conversation') || undefined,
            onSelect(contact){
                const link=doc.getElementById('messageStudentProfile');
                if(!link)return;
                const id=/^s:([1-9][0-9]*)$/.exec(contact.peer_id)?.[1];
                link.hidden=!id;
                if(id)link.href='admin-planning.html?student='+encodeURIComponent(id);
            }
        });
    }
    function mountProfile(container,student){
        profileController?.destroy();profileController=null;
        if(!admin() || !container || !student?.id || !root.BreteuilLessonMessaging)return;
        const section=doc.createElement('section');section.className='info-section admin-profile-messages';
        section.innerHTML='<h3>Messages</h3><div class="admin-messages-actions"><button type="button" data-admin-message-direct aria-expanded="false">Envoyer un message à l’élève</button><button type="button" data-admin-message-history aria-expanded="false">Échanges avec les moniteurs</button></div><div data-admin-profile-messages hidden></div>';
        const first=container.querySelector('.info-section');if(first)first.after(section);else container.appendChild(section);
        const panel=section.querySelector('[data-admin-profile-messages]');
        let active=null;
        const isActive=()=>section.isConnected && !panel.hidden && doc.getElementById('studentDetailsModal')?.classList.contains('active')!==false;
        const buttons=[section.querySelector('[data-admin-message-direct]'),section.querySelector('[data-admin-message-history]')];
        const switchView=kind=>{
            profileController?.destroy();profileController=null;
            active=active===kind?null:kind;panel.hidden=!active;
            buttons[0].setAttribute('aria-expanded',String(active==='direct'));buttons[1].setAttribute('aria-expanded',String(active==='history'));
            if(!active)return;
            profileController=root.BreteuilLessonMessaging.mount(panel,active==='direct'?{
                actorRole:'admin',compact:true,peerId:'s:'+student.id,isActive
            }:{actorRole:'admin',readOnly:true,studentId:String(student.id),isActive});
        };
        buttons[0].addEventListener('click',()=>switchView('direct'));
        buttons[1].addEventListener('click',()=>switchView('history'));
    }
    root.adminStudentMessages={mountProfile};
    if(doc.readyState==='loading')doc.addEventListener('DOMContentLoaded',init,{once:true});else init();
})(typeof window==='object'?window:{});
