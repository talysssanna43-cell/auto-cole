'use strict';
const { UUID, clean, email, validEmail, read, rows } = require('./partner-portal');
const { dateOnly } = require('./vehicle-registry');

const TABLE='organization_invoices';
const optional=(value,max)=>value==null?'':clean(value,max);
function details(body={}) {
    if (!UUID.test(body.quote_id||'') || !UUID.test(body.request_id||'')) throw Error('INVALID_ORGANIZATION_INVOICE');
    const source=body.billing_client;
    if (!source || typeof source!=='object' || Array.isArray(source)) throw Error('INVALID_ORGANIZATION_INVOICE');
    const buyer={type:'business',name:optional(source.name,180),address:optional(source.address,500),
        postal_code:optional(source.postal_code,12),city:optional(source.city,180),
        contact_name:optional(source.contact_name,180),email:email(source.email),phone:optional(source.phone,40),
        siren:optional(source.siren,20).replace(/\s/g,''),vat_number:optional(source.vat_number,50).toUpperCase()};
    if (buyer.name.length<2 || buyer.address.length<6
        || (buyer.siren&&!/^\d{9}$/.test(buyer.siren)) || (buyer.email&&!validEmail(buyer.email))) {
        throw Error('INVALID_ORGANIZATION_INVOICE_BUYER');
    }
    const value={billing_client:buyer,purchase_order_number:optional(body.purchase_order_number,100),
        accepted_on:dateOnly(body.accepted_on),service_date:dateOnly(body.service_date),due_date:dateOnly(body.due_date),
        acceptance_reference:optional(body.acceptance_reference,500),payment_terms:optional(body.payment_terms,1000),
        discount_terms:optional(body.discount_terms,500),late_payment_terms:optional(body.late_payment_terms,1000)};
    if (!value.accepted_on || !value.service_date || !value.due_date
        || value.service_date<value.accepted_on || value.acceptance_reference.length<8
        || [value.payment_terms,value.discount_terms,value.late_payment_terms].some(text=>text.length<3)) {
        throw Error('INVALID_ORGANIZATION_INVOICE_TERMS');
    }
    return value;
}
function summary(row) {
    return {id:row.id,quote_id:row.quote_request_id,organization_id:row.organization_id,candidate_id:row.candidate_id,
        invoice_number:row.invoice_number,issued_at:row.issued_at,invoice_kind:'organization_invoice',
        total_ttc_cents:Number(row.total_ttc_cents),collected_cents:0,remaining_due_cents:Number(row.total_ttc_cents),
        payment_status:'unpaid',billing_client:row.billing_client,service_date:row.service_date,due_date:row.due_date,
        description:row.issuance_snapshot?.description||'',forfait:row.issuance_snapshot?.forfait||null};
}
function missingMigration(error) {
    return ['42P01','PGRST205','PGRST202'].includes(error?.code)
        && /organization_invoices|issue_organization_invoice/.test(String(error.message||''));
}
async function list(db, {organizationId,candidateId}={}) {
    return rows(()=>{
        let query=db.from(TABLE).select('*');
        if (organizationId) query=query.eq('organization_id',organizationId);
        if (candidateId) query=query.eq('candidate_id',candidateId);
        return query.order('issued_at',{ascending:false}).order('id');
    });
}
async function quoteDetail(db,quoteId) {
    if (!UUID.test(quoteId||'')) throw Error('ORGANIZATION_QUOTE_NOT_FOUND');
    const row=await read(db.from('partner_quote_requests').select('*').eq('id',quoteId).maybeSingle());
    if (!row) throw Error('ORGANIZATION_QUOTE_NOT_FOUND');
    const quote=row.approved_quote;
    if (row.status!=='approved'||quote?.documentVersion!=='2026-12-03-approved-quote-v1'||quote.buyer?.type!=='organization') {
        throw Error('ORGANIZATION_QUOTE_NOT_APPROVED');
    }
    const [existing,candidate]=await Promise.all([
        read(db.from(TABLE).select('*').eq('quote_request_id',quoteId).maybeSingle()),
        read(db.from('partner_candidates').select('id').eq('id',row.candidate_id).eq('organization_id',row.organization_id).maybeSingle())
    ]);
    if (!candidate) throw Error('ORGANIZATION_QUOTE_SOURCE_MISMATCH');
    return {quote:{id:row.id,reference:row.approved_reference||quote.reference,status:row.status,
        amount_cents:quote.amountCents,pack_label:quote.offerName||quote.packId,
        approved_quote:quote,organization_id:row.organization_id,candidate_id:row.candidate_id},
        billing_client:{...quote.buyer,type:'business',postal_code:quote.buyer.postal_code||'',city:quote.buyer.city||''},
        terms:{payment_terms:'',discount_terms:'Aucun escompte pour paiement anticipé.',
            late_payment_terms:'En cas de retard : taux directeur de la BCE majoré de 10 points, exigible dès le lendemain de l’échéance. Indemnité forfaitaire de recouvrement de 40 €.'},
        invoice:existing?summary(existing):null};
}
module.exports={details,summary,list,quoteDetail,missingMigration};
