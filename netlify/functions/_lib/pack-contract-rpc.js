function packContractRpc(db, procedure, args) {
    return db.rpc(procedure + '_with_contract', args);
}

module.exports = { packContractRpc };
