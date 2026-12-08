const { makeBookHandler } = require('./_lib/booking-rpc');

exports.handler = makeBookHandler('student');
