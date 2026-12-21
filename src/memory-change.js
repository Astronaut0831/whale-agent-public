'use strict';

const STATE_NEW = /(还没|准备|计划|打算|下周|明天|将要|待办)/;
const STATE_DONE = /(已经|考完|做完|结束|取消|过去|完成)/;

function stateChange(a, b) {
  return (STATE_NEW.test(a) && STATE_DONE.test(b)) || (STATE_DONE.test(a) && STATE_NEW.test(b));
}

module.exports = { stateChange };
