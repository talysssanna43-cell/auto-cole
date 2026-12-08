(function () {
    var form = document.querySelector('.advice-search-form');
    if (!form) return;
    var search = document.getElementById('advice-search');
    var items = Array.from(document.querySelectorAll('.advice-item'));
    var results = document.querySelector('.advice-results');
    var empty = document.querySelector('.advice-empty');
    function normalize(value) {
        return String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr');
    }
    function refresh() {
        var words = normalize(search.value).trim().split(/\s+/).filter(Boolean);
        var count = 0;
        items.forEach(function (item) {
            var text = normalize(item.textContent);
            var match = words.every(function (word) { return text.includes(word); });
            item.hidden = !match;
            if (match) count++;
        });
        results.textContent = count + (count === 1 ? ' article' : ' articles');
        empty.hidden = count > 0;
    }
    form.addEventListener('submit', function (event) { event.preventDefault(); refresh(); });
    search.addEventListener('input', refresh);
    form.hidden = false;
    refresh();
})();
