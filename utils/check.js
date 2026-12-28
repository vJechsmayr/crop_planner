// Checks run by the GitHub Action on every pull request (node utils/check.js)
// - config.json is valid and every crop has the fields the planner needs
// - every crop, seed and villager has an image with a matching file name
// - the scripts parse
// - the ?v= parameters in index.html match VERSION in scripts/planner.js
var fs = require("fs");
var path = require("path");
var child = require("child_process");

var root = path.join(__dirname, "..");
var errors = [];
var warnings = [];

function read(file){
	return fs.readFileSync(path.join(root, file), "utf8");
}

// Exact (case-sensitive) file check, as GitHub Pages serves files
function has_file(dir, name){
	return fs.readdirSync(path.join(root, dir)).indexOf(name) != -1;
}

// config.json
var config;
try {
	config = JSON.parse(read("config.json"));
} catch (e){
	errors.push("config.json is not valid JSON: " + e.message);
}

if (config){
	var seasons = ["spring", "summer", "fall", "winter"];
	var ids = {};
	
	(config.crops || []).forEach(function(crop){
		var name = crop.id || crop.name || "(crop without id)";
		if (!crop.id) errors.push(name + ": missing id");
		if (ids[crop.id]) errors.push(name + ": duplicate id");
		ids[crop.id] = true;
		
		if (!crop.name) errors.push(name + ": missing name");
		if (typeof crop.sell != "number") errors.push(name + ": sell must be a number");
		if (typeof crop.buy != "number") errors.push(name + ": buy must be a number");
		if (!crop.harvest || typeof crop.harvest != "object") errors.push(name + ": missing harvest object");
		if (!Array.isArray(crop.stages) || !crop.stages.length) errors.push(name + ": missing stages");
		if (!Array.isArray(crop.seasons) || !crop.seasons.length){
			errors.push(name + ": missing seasons");
		} else {
			crop.seasons.forEach(function(season){
				if (seasons.indexOf(season) == -1) errors.push(name + ": unknown season " + season);
			});
		}
		
		if (!has_file("images/crops", crop.id + ".png")) errors.push(name + ": missing images/crops/" + crop.id + ".png");
		if (!has_file("images/seeds", crop.id + ".png")) errors.push(name + ": missing images/seeds/" + crop.id + ".png");
	});
	
	(config.fertilizer || []).forEach(function(fertilizer){
		if (fertilizer.id == "none") return;
		if (!has_file("images/fertilizer", fertilizer.id + ".png")) warnings.push("missing images/fertilizer/" + fertilizer.id + ".png");
	});
	
	seasons.forEach(function(season){
		((config.events || {})[season] || []).forEach(function(event){
			if (!(event.day >= 1 && event.day <= 28)) errors.push(season + " event " + event.name + ": day must be 1-28");
			if (event.festival) return;
			var image = String(event.name).toLowerCase() + ".png";
			if (!has_file("images/people", image)) errors.push(season + " " + event.day + ": missing images/people/" + image);
		});
	});
}

// Scripts parse
fs.readdirSync(path.join(root, "scripts")).forEach(function(file){
	if (!/\.js$/.test(file)) return;
	var result = child.spawnSync(process.execPath, ["--check", path.join(root, "scripts", file)], {encoding: "utf8"});
	if (result.status !== 0) errors.push("scripts/" + file + " has a syntax error:\n" + result.stderr);
});

// Cache busting parameters match the planner version
var version = (read("scripts/planner.js").match(/^var VERSION = "([^"]+)"/m) || [])[1];
if (!version){
	errors.push("scripts/planner.js: VERSION not found");
} else {
	var params = read("index.html").match(/\?v=[^"']+/g) || [];
	if (!params.length) errors.push("index.html: no ?v= parameters found");
	params.forEach(function(param){
		if (param != "?v=" + version) errors.push("index.html: " + param + " does not match VERSION " + version);
	});
}

// Report (::error:: / ::warning:: show up as annotations on the pull request)
warnings.forEach(function(message){ console.log("::warning::" + message); });
errors.forEach(function(message){ console.log("::error::" + message); });
console.log(errors.length + " error(s), " + warnings.length + " warning(s)");
process.exit(errors.length ? 1 : 0);
