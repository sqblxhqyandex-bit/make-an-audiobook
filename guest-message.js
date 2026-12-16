(function () {
  'use strict';

  var CATEGORIES = {
    bug: '遇到 bug 报错',
    suggestion: '功能建议',
    other: '其他'
  };
  var CONTENT_MAX = 2000;
  var CONTACT_MAX = 200;
  var PAGE_PATH_MAX = 300;

  function isValidCategory(value) {
    return Object.prototype.hasOwnProperty.call(CATEGORIES, value);
  }

  function errorMessage(status, data) {
    var code = data && typeof data.error === 'string' ? data.error : '';
    if (status === 429) return '提交过于频繁，请稍后再试。';
    if (status === 413) return '留言内容过长，请精简后重试。';
    if (status === 403) return '当前页面无法提交留言。';
    if (status === 503) return '留言服务暂时不可用，请稍后再试。';
    if (status >= 500) return '服务暂时不可用，请稍后再试。';
    if (status === 400) {
      var known = {
        'Invalid category': '请选择有效的留言分类。',
        'Message content is required': '请填写留言内容。',
        'Message content is too long': '留言内容不能超过 2000 字。',
        'Contact is too long': '联系方式不能超过 200 字。',
        'Page path is too long': '当前页面路径过长，无法提交留言。',
        'Payload too large': '留言内容过长，请精简后重试。',
        'Invalid request': '提交内容格式有误，请刷新页面后重试。'
      };
      return known[code] || '提交内容有误，请检查后重试。';
    }
    return '提交失败，请稍后再试。';
  }

  function mountForm(mount) {
    if (!mount || mount.getAttribute('data-guest-message-ready') === 'true') return;
    mount.setAttribute('data-guest-message-ready', 'true');
    while (mount.firstChild) mount.removeChild(mount.firstChild);

    var heading = document.createElement('h2');
    heading.id = 'guest-message-heading';
    heading.textContent = '访客留言';

    var intro = document.createElement('p');
    intro.className = 'guest-message-intro';
    intro.textContent = '遇到问题或有改进建议？欢迎留言告诉我们。无需登录，联系方式选填。';

    var form = document.createElement('form');
    form.className = 'guest-message-form';
    form.noValidate = true;

    var categoryField = document.createElement('div');
    categoryField.className = 'guest-message-field';
    var categoryLabel = document.createElement('label');
    categoryLabel.setAttribute('for', 'guest-message-category');
    categoryLabel.textContent = '留言分类（必选）';
    var category = document.createElement('select');
    category.id = 'guest-message-category';
    category.name = 'category';
    category.required = true;
    var placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '请选择分类';
    category.appendChild(placeholder);
    Object.keys(CATEGORIES).forEach(function (key) {
      var option = document.createElement('option');
      option.value = key;
      option.textContent = CATEGORIES[key];
      category.appendChild(option);
    });
    categoryField.appendChild(categoryLabel);
    categoryField.appendChild(category);

    var contentField = document.createElement('div');
    contentField.className = 'guest-message-field';
    var contentLabel = document.createElement('label');
    contentLabel.setAttribute('for', 'guest-message-content');
    contentLabel.textContent = '留言内容（必填）';
    var content = document.createElement('textarea');
    content.id = 'guest-message-content';
    content.name = 'content';
    content.rows = 5;
    content.maxLength = CONTENT_MAX;
    content.required = true;
    content.placeholder = '请描述遇到的问题、建议或其他内容…';
    content.setAttribute('aria-describedby', 'guest-message-content-hint');
    var contentHint = document.createElement('p');
    contentHint.id = 'guest-message-content-hint';
    contentHint.className = 'guest-message-hint';
    contentHint.textContent = '最多 ' + CONTENT_MAX + ' 字。';
    contentField.appendChild(contentLabel);
    contentField.appendChild(content);
    contentField.appendChild(contentHint);

    var contactField = document.createElement('div');
    contactField.className = 'guest-message-field';
    var contactLabel = document.createElement('label');
    contactLabel.setAttribute('for', 'guest-message-contact');
    contactLabel.textContent = '联系方式（选填）';
    var contact = document.createElement('input');
    contact.type = 'text';
    contact.id = 'guest-message-contact';
    contact.name = 'contact';
    contact.maxLength = CONTACT_MAX;
    contact.autocomplete = 'email';
    contact.placeholder = '邮箱、微信或其他联系方式';
    var contactHint = document.createElement('p');
    contactHint.className = 'guest-message-hint';
    contactHint.textContent = '仅用于回复你的问题。';
    contactField.appendChild(contactLabel);
    contactField.appendChild(contact);
    contactField.appendChild(contactHint);

    var submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'guest-message-submit';
    submit.textContent = '提交留言';

    var status = document.createElement('p');
    status.id = 'guest-message-status';
    status.className = 'guest-message-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    form.appendChild(categoryField);
    form.appendChild(contentField);
    form.appendChild(contactField);
    form.appendChild(submit);
    form.appendChild(status);
    mount.appendChild(heading);
    mount.appendChild(intro);
    mount.appendChild(form);

    function setStatus(message, kind) {
      status.textContent = message;
      status.classList.remove('is-success', 'is-error');
      if (kind) status.classList.add(kind);
    }

    var submitting = false;
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (submitting) return;

      var categoryValue = category.value;
      if (!isValidCategory(categoryValue)) {
        setStatus('请选择留言分类。', 'is-error');
        category.focus();
        return;
      }

      var contentValue = content.value.trim();
      if (!contentValue) {
        setStatus('请填写留言内容。', 'is-error');
        content.focus();
        return;
      }
      if (contentValue.length > CONTENT_MAX) {
        setStatus('留言内容不能超过 ' + CONTENT_MAX + ' 字。', 'is-error');
        content.focus();
        return;
      }

      var contactValue = contact.value.trim();
      if (contactValue.length > CONTACT_MAX) {
        setStatus('联系方式不能超过 ' + CONTACT_MAX + ' 字。', 'is-error');
        contact.focus();
        return;
      }

      if (typeof window.fetch !== 'function') {
        setStatus('当前浏览器不支持提交留言。', 'is-error');
        return;
      }

      var pagePath = (window.location && window.location.pathname) || '/';
      if (pagePath.length > PAGE_PATH_MAX) pagePath = pagePath.slice(0, PAGE_PATH_MAX);

      var payload = {
        category: categoryValue,
        content: contentValue,
        page_path: pagePath
      };
      if (contactValue) payload.contact = contactValue;

      submitting = true;
      var originalLabel = submit.textContent;
      submit.disabled = true;
      submit.textContent = '提交中…';
      submit.setAttribute('aria-busy', 'true');
      setStatus('', '');

      window.fetch('/api/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).then(function (response) {
        return response.text().then(function (text) {
          var data = null;
          if (text) {
            try { data = JSON.parse(text); } catch (error) { data = null; }
          }
          return { ok: response.ok, status: response.status, data: data };
        });
      }).then(function (result) {
        if (result.ok) {
          form.reset();
          setStatus('留言已提交，感谢反馈！', 'is-success');
        } else {
          setStatus(errorMessage(result.status, result.data), 'is-error');
        }
      }).catch(function () {
        setStatus('网络异常，请检查连接后重试。', 'is-error');
      }).then(function () {
        submitting = false;
        submit.disabled = false;
        submit.textContent = originalLabel;
        submit.removeAttribute('aria-busy');
      });
    });
  }

  function init() {
    var mount = document.querySelector('[data-guest-message]');
    if (mount) mountForm(mount);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
