/** A web page whose script counts clicks: what a reader did in it shows as its count, and a page that loaded again starts from 0. */
export const counterPage = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Counter</title></head>
<body>
<h1>Counter</h1>
<p>Clicks: <output id="count">0</output></p>
<button type="button" id="add">Add one</button>
<script>
let clicks = 0;
document.getElementById("add").addEventListener("click", () => { clicks += 1; document.getElementById("count").textContent = String(clicks); });
</script>
</body>
</html>
`;
