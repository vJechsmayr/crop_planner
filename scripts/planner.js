// CONSTANTS
var SEASON_DAYS = 28;
var YEAR_DAYS = SEASON_DAYS * 4;
var VERSION = "3.6";	// Also update the ?v= parameters in index.html (cache busting)
var DATA_VERSION = "3";


// Save/load helper functions
function SAVE_JSON(key, data){
	var json_data = JSON.stringify(data);
	localStorage.setItem(key + "_v" + DATA_VERSION, json_data);
}

function LOAD_JSON(key, raw_json){
	var json_data = localStorage.getItem(key + "_v" + DATA_VERSION);
	if (!json_data) return;
	if (raw_json) return json_data;
	return JSON.parse(json_data);
}

// Misc helper functions
function round(num, decimals){
	decimals = Math.pow(10, decimals || 0);
	return Math.round(num * decimals) / decimals;
}


// Read the planted crops and the current date from a Stardew Valley
// save file (XML). Returns {season, day, year, crops: [...]} or throws.
function PARSE_SAVE_FILE(xml_text){
	var doc = new DOMParser().parseFromString(xml_text, "text/xml");
	var root = doc.documentElement;
	if (!root || root.nodeName != "SaveGame" || doc.getElementsByTagName("parsererror").length)
		throw new Error("This is not a Stardew Valley save file.");
	
	// Direct child element by name
	function child(node, name){
		for (var i = 0; i < node.childNodes.length; i++){
			if (node.childNodes[i].nodeName == name) return node.childNodes[i];
		}
		return null;
	}
	
	// Text of a direct child element
	function text(node, name){
		var el = child(node, name);
		return el ? el.textContent.trim() : "";
	}
	
	// Item ids are numbers in older saves and strings such as "(O)465" in 1.6
	function item_id(value){
		return String(value || "").replace(/^\([A-Za-z]+\)/, "").trim().toLowerCase();
	}
	
	// Current date
	var seasons = ["spring", "summer", "fall", "winter"];
	var player = child(root, "player");
	var season = seasons.indexOf(text(root, "currentSeason").toLowerCase());
	if (season == -1 && player) season = parseInt(text(player, "seasonForSaveGame"));
	var day = parseInt(text(root, "dayOfMonth")) || (player && parseInt(text(player, "dayOfMonthForSaveGame")));
	var year = parseInt(text(root, "year")) || (player && parseInt(text(player, "yearForSaveGame"))) || 1;
	if (!(season >= 0 && season <= 3) || !(day >= 1 && day <= SEASON_DAYS))
		throw new Error("Could not read the current date from the save file.");
	
	// Locations the planner knows; the greenhouse is a top-level location
	// in older saves and the interior of a farm building since 1.6
	var farms = {"farm": "farm", "greenhouse": "greenhouse", "islandwest": "ginger_island"};
	var locations = [];
	$.each(["GameLocation", "indoors"], function(i, tag){
		var nodes = doc.getElementsByTagName(tag);
		for (var n = 0; n < nodes.length; n++) locations.push(nodes[n]);
	});
	
	var crops = [];
	$.each(locations, function(i, location){
		var farm = farms[text(location, "name").toLowerCase()];
		var features = child(location, "terrainFeatures");
		if (!farm || !features) return;
		
		var crop_nodes = features.getElementsByTagName("crop");
		for (var n = 0; n < crop_nodes.length; n++){
			var node = crop_nodes[n];
			if (!child(node, "phaseDays")) continue; // empty tilled soil
			
			var phases = [];
			var phase_days = child(node, "phaseDays");
			for (var p = 0; p < phase_days.childNodes.length; p++){
				if (phase_days.childNodes[p].nodeType == 1) phases.push(parseInt(phase_days.childNodes[p].textContent));
			}
			
			crops.push({
				farm: farm,
				seed: item_id(text(node, "seedIndex") || text(node, "netSeedIndex")),
				fertilizer: item_id(text(node.parentNode, "fertilizer")),
				phases: phases,
				phase: parseInt(text(node, "currentPhase")) || 0,
				day: parseInt(text(node, "dayOfCurrentPhase")) || 0,
				full_grown: text(node, "fullGrown") == "true",
				dead: text(node, "dead") == "true",
				forage: text(node, "forageCrop") == "true"
			});
		}
	});
	
	return {season: season, day: day, year: year, crops: crops};
}


// Angular app
angular.module("planner_app", ["checklist-model"])
	.controller("planner_controller", planner_controller);
	
function planner_controller($scope){
	
	/********************************
		PLANNER VARIABLES
	********************************/
	var self = this; window.planner = self;
	
	// Core data & objects
	self.config = {};
	self.loaded = false;
	self.sidebar;
	self.player;
	self.cellar;						// Casks aging in the cellar
	self.planner_modal;
	
	// Static planner data
	self.days = new Array(YEAR_DAYS);	// Array of days in a year (only used by one ng-repeat)
	self.seasons = [];					// Array of seasons
	self.SEASON_DAYS = SEASON_DAYS;		// Exposing SEASON_DAYS constant to app scope
	self.crops_list = []; 				// [id, id, ...]
	self.crops = {}; 					// {id: {data}}	
	self.fertilizer = {}; 				// [fertilizer, fertilizer, ...]
	self.events = {};					// Birthdays & festivals
	
	// State objects & variables
	self.years = [];
	
	self.cdate;							// Current date to add plan to
	self.cseason;						// Current season
	self.cmode = "farm";				// Current farm mode (farm / greenhouse / ginger island)
	self.cmodeName = "Farm";
	self.cyear;							// Current year
	
	self.newplan;
	self.editplan;
	
	// Core planner functions
	self.update = update;
	self.add_plan = add_plan;
	self.add_plan_key = add_plan_key;
	self.edit_plan = edit_plan;
	self.remove_plan = remove_plan;
	self.clear_season = clear_season;
	self.clear_year = clear_year;
	self.import_save_file = import_save_file;	// Import crops from a game save file
	self.clear_all = clear_all;
	self.open_plans = open_plans;
	
	self.inc_year = inc_year;			// Increment/decrement current year
	self.inc_season = inc_season;		// Increment/decrement current season
	self.set_season = set_season;		// Set current season
	self.cfarm = cfarm;					// Get current farm
	self.in_greenhouse = in_greenhouse; // Check if current farm mode == greenhouse
	self.toggle_mode = toggle_mode;		// Toggle current farm mode (farm / greenhouse)
	self.set_mode = set_mode;			// Set current farm mode (farm / greenhouse)
	
	self.get_season = get_season;		// Get season object by id
	self.get_date = get_date;			// Get formatted date string
	self.ci_set_sort = ci_set_sort;		// Set key to sort crop info by
	self.planner_valid_crops = planner_valid_crops;
	
	// Crop info search/filter settings
	self.cinfo_settings = {
		season: "spring",
		seasons: ["spring"],
		season_options: [],
		sort: "name",
		search: "",
		regrows: false,
		order: false,
		use_fbp: false,
	};
	
	// Sell prices sidebar settings
	self.prices_settings = {
		sort: "name",
		order: false,
		search: "",
		artisan: false,		// Artisan profession: artisan goods worth 40% more
	};
	self.prices_set_sort = prices_set_sort;	// Set key to sort sell prices by
	self.prices_sort_value = prices_sort_value;	// Value sell prices are sorted by
	self.get_price = get_price;				// Get sell price of a crop or its artisan goods
	
	// Villagers sidebar: gift tastes and schedules (villagers.json, loaded on first open)
	self.villagers = {
		loading: false,
		loaded: false,
		error: "",
		list: [],
		universal: [],		// Gifts everybody loves
		search: "",
		likes: false,		// Gift bag may also use liked gifts
		no_cooking: false,	// Hide dishes that have to be cooked in the kitchen
		bag: [],			// Smallest set of gifts that covers every villager
		uncovered: [],
		open: {},			// Expanded villagers
		open_groups: {},	// Expanded schedule groups (villager id + group index)
	};
	self.load_villagers = load_villagers;
	
	// Collections sidebar: fish caught, minerals and artifacts donated
	// (collections.json, loaded on first open; the ticks are kept in browser storage)
	self.collections = {
		loading: false,
		loaded: false,
		error: "",
		groups: [],			// Fish, Minerals, Artifacts
		current: null,		// Group shown in the sidebar
		search: "",			// Filter for the list of missing items
		collected: {},		// {group id: {item id: true}}
	};
	self.load_collections = load_collections;
	self.collection_toggle = collection_toggle;		// Tick/untick an item
	self.collection_has = collection_has;			// Is an item ticked
	self.collection_missing = collection_missing;	// Filter: unticked items matching the search
	self.collection_missing_count = collection_missing_count;
	self.get_collections_data = get_collections_data;
	self.set_collections_data = set_collections_data;
	self.update_gift_bag = update_gift_bag;
	self.villager_filter = villager_filter;
	self.villager_match = villager_match;
	self.gifts = gifts;
	
	
	/********************************
		PLANNER INITIALIZATION
	********************************/
	function init(){
		// Initialize planner variables
		self.sidebar = new Sidebar;
		self.player = new Player;
		self.planner_modal  = $("#crop_planner");
		
		for (var i = 0; i < self.days.length; i++) self.days[i] = i + 1;
		self.seasons = [new Season(0), new Season(1), new Season(2), new Season(3)];
		self.cseason = self.seasons[0];
		self.cinfo_settings.season_options = [self.seasons[0], self.seasons[1], self.seasons[2]];
		
		// Enable bootstrap tooltips
		$("body").tooltip({selector: "[data-toggle=tooltip]", trigger: "hover", container: "body"});
		
		// Keydown events
		$(document).keydown(function(e){
			if (planner_event_handler(e)) return;
			if (self.sidebar.keydown(e)) return;
		});
		
		// On modal close: save plans and update
		self.planner_modal.on("hide.bs.modal", function(){
			// Only if currently editing
			if (self.editplan){
				self.editplan = null;
				self.update(self.cyear);
				$scope.$apply();
			}
		});
		
		// Development mode
		// has issues in Firefox, works fine in Chrome
		if (window.location.hash == "#dev"){
			console.log("Development mode enabled.");
			
			// Update CSS every 400 ms
			var stylesheet = $("link[href^='style.css']");
			var stylesheet_url = stylesheet.attr("href");
			setInterval(function(){
				var time = Date.now();
				stylesheet.attr("href", stylesheet_url + "?t=" + time);
			}, 400);
		}
		
		// Load planner config data
		$.ajax({
			url: "config.json?v=" + VERSION,
			dataType: "json",
			success: function(config){
				self.config = config;
				
				// Process crop data
				$.each(self.config.crops, function(i, crop){
					crop = new Crop(crop);
					self.crops_list.push(crop);
					self.crops[crop.id] = crop;
				});
				
				// Process fertilizer data
				$.each(self.config.fertilizer, function(i, fertilizer){
					fertilizer = new Fertilizer(fertilizer);
					self.config.fertilizer[i] = fertilizer;
					self.fertilizer[fertilizer.id] = fertilizer;
				});
				
				// Process events data
				var s_index = 0;
				$.each(self.config.events, function(season_name, season){
					$.each(season, function(ii, c_event){
						c_event.season = s_index;
						c_event = new CalendarEvent(c_event);
						if (self.events[c_event.date]) self.events[c_event.date].others.push(c_event);
						else self.events[c_event.date] = c_event;						
					});
					
					s_index++;
				});
				
				// Create newplan template
				self.newplan = new Plan;
				
				// Load cellar products and saved cask batches
				self.cellar = new Cellar;
				
				// Load the ticked fish, minerals and artifacts
				var collected;
				try { collected = LOAD_JSON("collections"); } catch (e){ collected = null; }
				set_collections_data(collected);
				
				// Load saved plans from browser storage
				var plan_count = load_data();
				
				// Create first year if it doesn't exist
				if (!self.years.length) self.years.push(new Year(0));
				
				// Set current year to first year
				self.cyear = self.years[0];
				
				// Debug info
				console.log("Loaded " + self.crops_list.length + " crops.");
				console.log("Loaded " + plan_count + " plans into " + self.years.length + " year(s).");
				
				// Update plans
				update(self.years[0].data.farm, true); // Update farm
				update(self.years[0].data.greenhouse, true); // Update greenhouse
				update(self.years[0].data.ginger_island, true); // Update ginger island
				
				self.loaded = true;
				$scope.$apply();
			},
			error: function(xhr, status, error){
				if (!xhr.responseText) return;
				alert("An error occurred in loading planner data. Check the browser console.");
				console.log("Error: ", status);
				console.log("Reason: ", error);
			}
		});
	}
	
	
	/********************************
		CORE PLANNER FUNCTIONS
	********************************/
	// Planner general event handler
	function planner_event_handler(e){
		// Not focused on anything
		if ($(document.activeElement).is("input") || $(document.activeElement).is("textarea")) return;
		
		// Sidebar must be closed
		if (self.sidebar.is_open()) return;
		
		// Planner modal must be closed
		if (self.planner_modal.hasClass("in")) return;
		
		var event_handled = true;
		if (e.which == 39){
			// Right arrow
			self.inc_season(1);
		} else if (e.which == 37){
			// Left arrow
			self.inc_season(-1);
		} else if (e.which == 27){
			// ESC
			self.sidebar.open("cropinfo");
		} else if (e.which == 192){
			// Tilde
			self.toggle_mode();
		} else {
			event_handled = false;
		}
		
		if (event_handled){
			e.preventDefault();
			$scope.$apply();
			return true;
		}
	}
	
	// Save plan data to browser storage
	function save_data(){
		// Save plan data
		var plan_data = [];
		$.each(self.years, function(i, year){
			var year_data = year.get_data();
			//if (!year_data) return; // continue
			plan_data.push(year_data);
		});
		SAVE_JSON("plans", plan_data);
	}
	
	// Load plan data from browser storage
	function load_data(){
		// Load plan data
		var plan_data = LOAD_JSON("plans");
		if (!plan_data) return 0;
		
		var plan_count = 0;
		self.years = [];
		$.each(plan_data, function(i, year_data){
			var new_year = new Year(i);
			plan_count += new_year.set_data(year_data);
			self.years.push(new_year);
		});
		if (!self.years.length) self.years.push(new Year(0));
		self.cyear = self.years[0];
		
		return plan_count;
	}
	
	// Update planner info of current farm/year
	function update(farm, full_update){
		// Received year, expected farm
		if (farm instanceof Year) farm = farm.farm();
		
		// If farm is null, get first farm/year
		farm = farm || self.years[0].farm();

		if(farm.greenhouse || farm.ginger_island){
			update_multiyear_farm(farm);
			return;
		};
		
		// Update all years after this one VS just this year
		full_update = full_update || (farm.greenhouse && farm.has_regrowing_crops());
		
		// Reset harvests
		farm.harvests = [];
		
		// Reset financial totals
		farm.totals = {};
		farm.totals.day = {};
		farm.totals.season = [new Finance, new Finance, new Finance, new Finance];
		farm.totals.year = new Finance;
		
		// Rebuild data
		$.each(farm.plans, function(date, plans){
			date = parseInt(date);
			
			$.each(plans, function(i, plan){
				var crop = plan.crop;
				var first_harvest = date + plan.get_grow_time();
				var planting_cost = plan.get_cost();
				var season = self.seasons[Math.floor((plan.date-1)/SEASON_DAYS)];
				var crop_end = crop.end;
				
				if (farm.greenhouse || farm.ginger_island){
					crop_end = YEAR_DAYS; //Greenhouse or Ginger Island can grow all year
				}
				
				// Update daily costs for planting
				if (!farm.totals.day[date]) farm.totals.day[date] = new Finance;
				var d_plant = farm.totals.day[date];
				d_plant.profit.min -= planting_cost;
				d_plant.profit.max -= planting_cost;
				
				// Update seasonal costs for planting
				var s_plant_total = farm.totals.season[season.index];
				s_plant_total.profit.min -= planting_cost;
				s_plant_total.profit.max -= planting_cost;
				
				// Update seasonal number of plantings
				s_plant_total.plantings += plan.amount;
				
				// Crops with fixed harvest days: wait for the first one
				while (first_harvest <= crop_end && !crop.is_harvest_day(first_harvest)) first_harvest++;
				
				// If first harvest of crop occurs after its
				// growth season(s), continue $.each
				if (first_harvest > crop_end) return;
				
				// Initial harvest
				var harvests = [];
				harvests.push(new Harvest(plan, first_harvest));
				
				// Regrowth harvests
				if (crop.regrow){
					var regrowths = Math.floor((crop_end - first_harvest) / crop.regrow);
					for (var i = 1; i <= regrowths; i++){
						var regrow_date = first_harvest + (i * crop.regrow);
						if (regrow_date > crop_end) break;
						if (!crop.is_harvest_day(regrow_date)) continue;
						harvests.push(new Harvest(plan, regrow_date, true));
					}
				}
				
				// Assign harvests to plan object
				plan.harvests = harvests;
				
				// Add up all harvests
				for (var i = 0; i < harvests.length; i++){
					var harvest = harvests[i];
					
					// Update harvests
					if (!farm.harvests[harvest.date]) farm.harvests[harvest.date] = [];
					farm.harvests[harvest.date].push(harvest);
					
					// Update daily revenues from harvests
					if (!farm.totals.day[harvest.date]) farm.totals.day[harvest.date] = new Finance;
					var d_harvest = farm.totals.day[harvest.date];
					d_harvest.profit.min += harvest.revenue.min;
					d_harvest.profit.max += harvest.revenue.max;
					
					// Update seasonal revenues from harvests
					var h_season = Math.floor((harvest.date - 1) / SEASON_DAYS);
					var s_harvest_total = farm.totals.season[h_season];
					s_harvest_total.profit.min += harvest.revenue.min;
					s_harvest_total.profit.max += harvest.revenue.max;
					
					// Update seasonal number of harvests
					s_harvest_total.harvests.min += harvest.yield.min;
					s_harvest_total.harvests.max += harvest.yield.max;
				}
			});
		});
		
		// Add up annual total
		for (var i = 0; i < farm.totals.seasons; i++){
			var season = farm.totals.seasons[i];
			var y_total = farm.totals.year;
			y_total.profit.min += season.profit.min
			y_total.profit.max += season.profit.max
		}
		
		// Update next year
		if (full_update){
			var next_year = farm.year.next();
			if (!next_year) return;
			update(next_year, true);
		}
	}

	// Multiyear-Update for greenhouse and ginger island
	function update_multiyear_farm(sample_farm){
		var farmType = "farm";
		if(sample_farm.greenhouse) farmType = "greenhouse";
		if(sample_farm.ginger_island) farmType = "ginger_island";

		// All Years that have this farm type
		var farms = [];
		for(var i = 0; i < self.years.length; i++){
			var yearFarm = self.years[i].data[farmType];
			farms.push(yearFarm);

			// Reset harvests & total per year
			yearFarm.harvests = [];
			yearFarm.totals = {};
			yearFarm.totals.day = {};
			yearFarm.totals.season = [new Finance, new Finance, new Finance, new Finance];
			yearFarm.totals.year = new Finance;
		}

		var totalYears = self.years.length;
		var globalEnd = totalYears * YEAR_DAYS; // last day of simulated days (all years)

		// iterate through all years' plans
		for (var year_index = 0; year_index < totalYears; year_index++){
			var farm = farms[year_index];

			$.each(farm.plans, function(date, plans){
				date = parseInt(date);

				$.each(plans, function(i, plan){
					var crop = plan.crop;
					if(!crop) return;

					var growDays = plan.get_grow_time();
					var planting_cost = plan.get_cost();

					//global Planting date all years
					var globalPlant = (year_index * YEAR_DAYS) + date;
					var first_harvest_global = globalPlant + growDays;

					// Planting cost only on planting day/year
					if(!farm.totals.day[date]) farm.totals.day[date] = new Finance;
					var d_plant = farm.totals.day[date];
					d_plant.profit.min -= planting_cost;
					d_plant.profit.max -= planting_cost;

					var season = self.seasons[Math.floor((date-1)/SEASON_DAYS)];
					var s_plant_total = farm.totals.season[season.index];
					s_plant_total.profit.min -= planting_cost;
					s_plant_total.profit.max -= planting_cost;
					s_plant_total.plantings += plan.amount;

					// if first harvest is beyond simulated years, finish
					if(first_harvest_global > globalEnd) return;

					var harvests = [];
					var hasRegrow = !!crop.regrow;
					var globalHarvest = first_harvest_global;
					var isFirst = true;

					//All harvests within simulated years
					while(globalHarvest <= globalEnd){
						//Global Day -> Yearindex, Day in year
						var targetYearIndex = Math.floor((globalHarvest -1) / YEAR_DAYS);
						var localDay = ((globalHarvest -1) % YEAR_DAYS) +1;

						var targetFarm = farms[targetYearIndex];
						if(!targetFarm) break;

						// Crops with fixed harvest days: skip to the next one
						if(!crop.is_harvest_day(localDay, true)){
							globalHarvest++;
							continue;
						}

						//Harvest Object with day in year
						var harvest = new Harvest(plan, localDay, !isFirst);
						harvests.push(harvest);

						// Harvest in target farm
						if(!targetFarm.harvests[localDay]) targetFarm.harvests[localDay] = [];
						targetFarm.harvests[localDay].push(harvest);

						// Day Profit Update
						if(!targetFarm.totals.day[localDay]) targetFarm.totals.day[localDay] = new Finance;
						var d_harvest = targetFarm.totals.day[localDay];
						d_harvest.profit.min += harvest.revenue.min;
						d_harvest.profit.max += harvest.revenue.max;

						// Season Profit Update
						var h_season = Math.floor((localDay - 1) / SEASON_DAYS);
						var s_harvest_total = targetFarm.totals.season[h_season];
						s_harvest_total.profit.min += harvest.revenue.min;
						s_harvest_total.profit.max += harvest.revenue.max;
						s_harvest_total.harvests.min += harvest.yield.min;
						s_harvest_total.harvests.max += harvest.yield.max;

						// only harvest, when no regrow
						if(!hasRegrow) break;

						// next regrow harvest
						globalHarvest += crop.regrow;
						isFirst = false;
					}

					// For Plan: all (multi-year) harvests
					plan.harvests = harvests;
				});
			});
		}

		// Year Totals per Year from Season Totals
		for(var y=0; y < totalYears; y++){
			var farm = farms[y];
			for (var i = 0; i < farm.totals.seasons; i++){
				var season = farm.totals.seasons[i];
				farm.totals.year.profit.min += season.profit.min;
				farm.totals.year.profit.max += season.profit.max;
		}
	}
}
	
	// Add self.newplan to plans list
	function add_plan(date, auto_replant){
		if (!validate_plan_amount()) return;
		self.cyear.add_plan(self.newplan, date, auto_replant);
		self.newplan = new Plan;
	}
	
	// Add plan to plans list on enter keypress
	function add_plan_key(date, e){
		if (e.which != 13) return;
		if (!validate_plan_amount()) return;
		add_plan(date);
	}
	
	// Validate newplan amount
	function validate_plan_amount(){
		// Remove all whitespace
		var amount = (self.newplan.amount + "") || "";
		amount = amount.replace(/\s/g, "");
		
		// Is empty string
		if (!amount){
			self.newplan.amount = 1;
			return;
		}
		
		// Check if input is in gold
		if (amount.toLowerCase().endsWith("g")){
			var match = amount.match(/^([0-9]+)g$/i)
			if (!match) return;
			
			var gold = parseInt(match[1] || 0);
			var crop = self.crops[self.newplan.crop_id];
			if (!crop) return;
			amount = Math.floor(gold / crop.buy);
			amount = amount || 1;
			self.newplan.amount = amount;
			return;
		}
		
		// Invalid non-integer amount
		if (!amount.match(/^[0-9]+$/)) return;
		
		// Parse normal integer input
		amount = parseInt(amount || 0);
		if (amount <= 0) return;
		
		return true;
	}
	
	// Edit plan
	function edit_plan(plan, save){
		if (save){
			self.editplan = null;
			save_data();
			update(self.cyear);
			return;
		} else if (self.editplan){
			// Other edit already open
			save_data();
			update(self.cyear);
		}
		
		self.editplan = plan;
	}
	
	// Remove plan from plans list of current farm/year
	function remove_plan(date, index){
		self.editplan = null;
		self.cyear.remove_plan(date, index);
	}
	
	// Remove plans from current farm/season
	function clear_season(season){
		var full_update = self.cfarm().has_regrowing_crops(season);
		for (var date = season.start; date <= season.end; date++){
			self.cfarm().plans[date] = [];
		}
		save_data();
		update(self.cyear, full_update);
	}
	
	// Remove plans from current farm/year
	function clear_year(year){
		var farm = year.farm();
		var full_update = farm.has_regrowing_crops();
		$.each(farm.plans, function(date, plans){
			farm.plans[date] = [];
		});
		save_data();
		update(year, full_update);
	}
	
	// Import the crops currently growing in a Stardew Valley save file into
	// the current year; returns a summary of what was imported
	function import_save_file(xml_text, clear_first){
		var save = PARSE_SAVE_FILE(xml_text);
		var today = (save.season * SEASON_DAYS) + save.day;
		var year = self.cyear;
		
		// Look up crops/fertilizers by their in-game item id
		var crops_by_seed = {};
		$.each(self.crops_list, function(i, crop){
			if (crop.index !== undefined) crops_by_seed[String(crop.index).toLowerCase()] = crop;
		});
		var fertilizer_by_item = {};
		$.each(self.fertilizer, function(id, fertilizer){
			if (fertilizer.index !== undefined) fertilizer_by_item[String(fertilizer.index)] = fertilizer;
		});
		
		var result = {plans: 0, crops: 0, dead: 0, forage: 0, unknown: 0, unknown_ids: [], adjusted: 0};
		var groups = {}; // one plan per year, farm, date, crop and fertilizer
		
		$.each(save.crops, function(i, entry){
			if (entry.dead){ result.dead++; return; }
			if (entry.forage){ result.forage++; return; }
			
			var crop = crops_by_seed[entry.seed];
			if (!crop){
				result.unknown++;
				var seed_name = entry.seed || "?";
				if (result.unknown_ids.indexOf(seed_name) == -1) result.unknown_ids.push(seed_name);
				return;
			}
			
			var fertilizer = fertilizer_by_item[entry.fertilizer] || self.fertilizer["none"];
			
			// The last phase of a crop is its harvestable state
			var growth_phases = entry.phases.slice(0, Math.max(0, entry.phases.length - 1));
			var growing = entry.phase < growth_phases.length;
			
			var date;
			var target_year = year;
			if (growing){
				// Days since planting = completed phases + days in current phase
				var elapsed = entry.day;
				for (var p = 0; p < entry.phase; p++) elapsed += growth_phases[p];
				date = today - elapsed;
				
				// Planted last year (greenhouse / Ginger Island)
				if (date < 1){
					var previous = year.previous();
					if (previous){
						target_year = previous;
						date += YEAR_DAYS;
					}
					if (date < 1){
						date = 1;
						result.adjusted++;
					}
				}
			} else {
				// Mature crop: its real plant date is unknown, so use the latest
				// one that puts the next harvest on the right day
				var probe = new Plan({crop: crop.id, amount: 1, fertilizer: fertilizer.id});
				var next_harvest = today;
				if (crop.regrow && entry.full_grown && entry.day > 0) next_harvest = today + entry.day;
				date = next_harvest - probe.get_grow_time();
				if (crop.regrow){
					if (next_harvest > today) date -= crop.regrow;
					while (date < 1) date += crop.regrow;
				} else if (date < 1){
					date = 1;
					result.adjusted++;
				}
			}
			
			var key = [target_year.index, entry.farm, date, crop.id, fertilizer.id].join("|");
			if (!groups[key]){
				groups[key] = {year: target_year, farm: entry.farm, date: date, crop: crop.id, fertilizer: fertilizer.id, amount: 0};
			}
			groups[key].amount++;
			result.crops++;
		});
		
		// Clear the current year's plans first
		if (clear_first){
			$.each(year.data, function(type, farm){
				$.each(farm.plans, function(date){ farm.plans[date] = []; });
			});
		}
		
		// Add one plan per group
		$.each(groups, function(key, group){
			var plan = new Plan({crop: group.crop, amount: group.amount, fertilizer: group.fertilizer}, group.farm != "farm");
			plan.date = group.date;
			group.year.data[group.farm].plans[group.date].push(plan);
			result.plans++;
		});
		
		save_data();
		update(self.years[0].data.farm, true);
		update(self.years[0].data.greenhouse, true);
		update(self.years[0].data.ginger_island, true);
		
		result.season = self.seasons[save.season].name;
		result.day = save.day;
		result.year = save.year;
		return result;
	}
	
	// Remove all plans
	function clear_all(){
		if (!confirm("Permanently clear all plans?")) return;
		self.years = [new Year(0)];
		self.cyear = self.years[0];
		save_data();
		update(null, true);
	}
	
	// Open crop planner modal
	function open_plans(date){
		self.planner_modal.modal();
		self.cdate = date;
	}
	
	////////////////////////////////
	
	// Increment/decrement current year; creates new year if necessary
	function inc_year(direction){
		direction = direction > 0 ? true : false;
		
		if (direction){
			// Next year
			self.cyear = self.cyear.next(true);
		} else {
			// Previous year
			var prev_year = self.cyear.previous();
			if (!prev_year) return;
			self.cyear = prev_year;
		}
	}
	
	// Increment/decrement current season; creates new year if necessary
	function inc_season(direction){
		direction = direction > 0 ? true : false;
		var next_season = direction ? self.cseason.index + 1 : self.cseason.index - 1;
		
		if (next_season > 3){
			// Next season
			next_season = 0;
			self.cyear = self.cyear.next(true);
		} else if (next_season < 0) {
			// Previous season
			next_season = 3;
			var prev_year = self.cyear.previous();
			if (!prev_year) return;
			self.cyear = prev_year;
		}
		
		self.set_season(next_season);
	}
	
	// Set current season
	function set_season(index){
		self.cseason = self.seasons[index];
		self.newplan.crop_id = null;
	}
	
	// Get current farm object of current year
	function cfarm(){
		if (!self.cyear) return {};
		return self.cyear.farm();
	}
	
	// Check if current farm mode is greenhouse
	function in_greenhouse(){
		return self.cmode == "greenhouse" || self.cmode == "ginger_island";
	}
	
	// Toggle current farm mode
	function toggle_mode(){
		if (self.cmode == "farm"){
			set_mode("greenhouse");
		} else if (self.cmode == "greenhouse"){
			set_mode("ginger_island");
		} else{
			set_mode("farm");
		}
	}
	
	// Set current farm mode
	function set_mode(mode){
		self.cmode = mode;
		self.cmodeName = mode.replace("_", " ");
	}
	
	////////////////////////////////
	
	// Get season object by id name or date
	function get_season(id){
		// Get season containing a date
		if (typeof id == "number"){
			return self.seasons[Math.floor((id - 1) / SEASON_DAYS)];
		}
		
		// Get season by string ID
		for (var i = 0; i < self.seasons.length; i++){
			if (self.seasons[i].id == id) return self.seasons[i];
		}
	}
	
	// Get formatted date
	function get_date(real_date, format){
		real_date = real_date || self.cdate;
		if (!real_date) return;
		date = real_date % SEASON_DAYS || SEASON_DAYS;
		
		var nth = "th"; // st nd rd th
		if (date <= 3 || date >= 21){
			switch((date % 100) % 10){
				case 1: nth = "st"; break;
				case 2: nth = "nd"; break;
				case 3: nth = "rd"; break;
			}
		}
		
		var days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
		var day = days[date % 7];
		var season = self.seasons[Math.floor((real_date - 1) / SEASON_DAYS)];
		season = season.name;
		
		var str = format.replace("%l", day)
						.replace("%j", date)
						.replace("%S", nth)
						.replace("%F", season);
		
		return str;
	}
	
	// Set key to sort crop info by
	function ci_set_sort(key){
		if (self.cinfo_settings.sort == key){
			self.cinfo_settings.order = !self.cinfo_settings.order;
		} else {
			self.cinfo_settings.sort = key;
			self.cinfo_settings.order = false;
		}
	}
	
	// Set key to sort sell prices by
	function prices_set_sort(key){
		if (self.prices_settings.sort == key){
			self.prices_settings.order = !self.prices_settings.order;
		} else {
			self.prices_settings.sort = key;
			self.prices_settings.order = false;
		}
	}
	
	// Value to sort the sell prices by (crops without the product first)
	function prices_sort_value(crop){
		var key = self.prices_settings.sort;
		if (key == "name") return crop.name;
		var price = crop.prices[key];
		return price === null ? -1 : price;
	}
	
	// Get sell price of a crop (key: regular/silver/gold) or of the
	// artisan goods made from it (key: preserves/keg/aged), with
	// profession bonuses applied; returns null if there is no such product
	function get_price(crop, key){
		var price = crop.prices[key];
		if (price === null || price === undefined) return null;
		
		var raw = (key == "regular" || key == "silver" || key == "gold");
		if (raw && self.player.tiller) return Math.floor(price * 1.1);
		if (!raw && self.prices_settings.artisan) return Math.floor(price * 1.4);
		return price;
	}
	
	// Filter crops that can be planted in the planner's drop down list
	function planner_valid_crops(crop){
		return self.in_greenhouse() || crop.can_grow(self.cseason, true);
	}
	
	
	// Load gift tastes and schedules of the villagers
	function load_villagers(){
		var data = self.villagers;
		if (data.loaded || data.loading) return;
		data.loading = true;
		data.error = "";
		
		$.ajax({
			url: "villagers.json?v=" + VERSION,
			dataType: "json",
			success: function(result){
				data.list = result.villagers;
				data.universal = result.universal_loves;
				data.loaded = true;
				data.loading = false;
				update_gift_bag();
				$scope.$apply();
			},
			error: function(){
				data.loading = false;
				data.error = "Could not load villagers.json";
				$scope.$apply();
			}
		});
	}
	
	// Load the fish, minerals and artifacts that can be collected
	function load_collections(){
		var data = self.collections;
		if (data.loaded || data.loading) return;
		data.loading = true;
		data.error = "";
		
		$.ajax({
			url: "collections.json?v=" + VERSION,
			dataType: "json",
			success: function(result){
				data.groups = result.groups;
				$.each(data.groups, function(i, group){
					$.each(group.sections, function(ii, section){
						$.each(section.items, function(iii, item){
							item.image = "images/collections/" + item.image + ".png";
							item.optional = !!section.optional;
							
							// Lower case text the search looks through
							item.text = [item.name, section.name, (item.where || []).join(" "), item.time, item.season, item.weather].join(" ").toLowerCase();
						});
					});
				});
				data.current = data.groups[0];
				data.loaded = true;
				data.loading = false;
				update_collection_counts();
				$scope.$apply();
			},
			error: function(){
				data.loading = false;
				data.error = "Could not load collections.json";
				$scope.$apply();
			}
		});
	}
	
	// Count the ticked items of every group; items of optional sections
	// (not needed for the achievement) are counted separately
	function update_collection_counts(){
		$.each(self.collections.groups, function(i, group){
			var collected = self.collections.collected[group.id] || {};
			group.total = 0;
			group.done_count = 0;
			$.each(group.sections, function(ii, section){
				section.done_count = 0;
				$.each(section.items, function(iii, item){
					if (collected[item.id]) section.done_count++;
				});
				if (section.optional) return;
				group.total += section.items.length;
				group.done_count += section.done_count;
			});
		});
	}
	
	// Is an item ticked (caught / donated)
	function collection_has(group, item){
		var collected = self.collections.collected[group.id];
		return !!(collected && collected[item.id]);
	}
	
	// Tick or untick an item and save
	function collection_toggle(group, item){
		var collected = self.collections.collected;
		if (!collected[group.id]) collected[group.id] = {};
		if (collected[group.id][item.id]) delete collected[group.id][item.id];
		else collected[group.id][item.id] = true;
		
		update_collection_counts();
		SAVE_JSON("collections", get_collections_data());
	}
	
	// Filter for the list of missing items of the current group
	function collection_missing(item){
		var group = self.collections.current;
		if (!group || collection_has(group, item)) return false;
		var search = (self.collections.search || "").toLowerCase().trim();
		return !search || item.text.indexOf(search) != -1;
	}
	
	// Number of items of a section that are still missing
	function collection_missing_count(section){
		return section.items.length - (section.done_count || 0);
	}
	
	// Ticked items for saving/exporting: {group id: [item id, ...]}
	function get_collections_data(){
		var data = {};
		$.each(self.collections.collected, function(group_id, items){
			var ids = [];
			$.each(items, function(item_id, ticked){ if (ticked) ids.push(item_id); });
			if (ids.length) data[group_id] = ids.sort();
		});
		return data;
	}
	
	// Replace the ticked items with saved/imported data; anything unreadable is skipped
	function set_collections_data(data){
		var collected = {};
		if (data && typeof data == "object"){
			$.each(data, function(group_id, ids){
				if (!$.isArray(ids)) return;
				collected[group_id] = {};
				$.each(ids, function(i, id){
					if (typeof id == "string") collected[group_id][id] = true;
				});
			});
		}
		self.collections.collected = collected;
		update_collection_counts();
	}
	
	// Smallest set of gifts so that every villager gets one they love (or like)
	// Greedy set cover: always take the gift that pleases the most remaining villagers
	function update_gift_bag(){
		var data = self.villagers;
		var items = {};
		var remaining = {};
		var remaining_count = 0;
		
		function add(villager, item, loved){
			if (data.no_cooking && item.cooked) return;
			if (!items[item.name]) items[item.name] = {name: item.name, image: item.image, fans: {}};
			if (!items[item.name].fans[villager.id]) items[item.name].fans[villager.id] = {villager: villager, loved: loved};
		}
		
		$.each(data.list, function(i, villager){
			remaining[villager.id] = true;
			remaining_count++;
			$.each(villager.loves, function(j, item){ add(villager, item, true); });
			if (data.likes) $.each(villager.likes, function(j, item){ add(villager, item, false); });
		});
		
		var bag = [];
		while (remaining_count > 0){
			var best = null;
			var best_score = 0;
			$.each(items, function(key, item){
				// A loved gift counts slightly more than a liked one
				var score = 0;
				$.each(item.fans, function(id, fan){
					if (remaining[id]) score += fan.loved ? 1.01 : 1;
				});
				if (score > best_score || (score == best_score && best && item.name < best.name)){
					best = item;
					best_score = score;
				}
			});
			if (!best) break;
			
			var entry = {name: best.name, image: best.image, fans: []};
			$.each(best.fans, function(id, fan){
				if (!remaining[id]) return;
				entry.fans.push(fan);
				delete remaining[id];
				remaining_count--;
			});
			bag.push(entry);
		}
		
		data.bag = bag;
		data.uncovered = $.grep(data.list, function(villager){ return remaining[villager.id]; });
	}
	
	// Gift of a villager matching the search text, as text ("loves Pumpkin" / "likes Quartz")
	// [returns a string: a new object per call would never settle in Angular's digest]
	function villager_match(villager){
		var search = $.trim(self.villagers.search).toLowerCase();
		if (!search) return "";
		
		function find(list){
			for (var i = 0; i < list.length; i++){
				if (list[i].name.toLowerCase().indexOf(search) != -1) return list[i];
			}
		}
		
		var item = find(gifts(villager.loves));
		if (item) return "loves " + item.name;
		item = find(gifts(villager.likes));
		if (item) return "likes " + item.name;
		return "";
	}
	
	// Search by villager name or by gift
	function villager_filter(villager){
		var search = $.trim(self.villagers.search).toLowerCase();
		if (!search) return true;
		if (villager.name.toLowerCase().indexOf(search) != -1 || villager.id.indexOf(search) != -1) return true;
		return !!villager_match(villager);
	}
	
	// Gifts of a list that are shown: without cooked dishes if cooking is switched off
	// [the filtered list is cached per list so Angular gets the same array every digest]
	function gifts(list){
		if (!self.villagers.no_cooking) return list;
		if (!list.uncooked) list.uncooked = $.grep(list, function(item){ return !item.cooked; });
		return list.uncooked;
	}
	
	
	/********************************
		CLASSES
	********************************/
	/****************
		Sidebar class - controlling the sidebar [single instance]
	****************/
	function Sidebar(){
		var self = this;
		self.mode = "";
		self.crop = null; // crop object
		
		self.keydown = keydown;
		self.open = open_view;
		self.close = close_view;
		self.is_open = is_open;
		self.open_crop = open_crop;
		self.back = back;
		self.export_data = export_data;
		self.import_data = import_data;
		self.legacy_import_data = legacy_import_data;
		self.import_save_file = import_save_file;
		self.save_import = {clear: false, error: "", result: null};
		
		function keydown(e){
			// Sidebar must be open
			if (!self.is_open()) return;
			
			var event_handled = true;
			if (e.which == 27){
				// ESC
				back();
			} else {
				event_handled = false
			}
			
			if (event_handled){
				e.preventDefault();
				$scope.$apply();
				return true;
			}
		}
		
		function close_view(){
			open_view("");
		}
		
		function is_open(){
			return self.mode != "";
		}
		
		function open_view(view){
			// Toggle off
			if (self.mode == view)
				view = "";
			
			// Clear properties & save on close
			if (!view){
				self.crop = null;
				planner.cinfo_settings.search = "";
				planner.player.save();
				planner.update(null, true);
			} else {
				// Set certain properties on open
				if (planner.cseason.id != "winter")
					planner.cinfo_settings.seasons = [planner.cseason.id];
				if (view == "villagers") planner.load_villagers();
				if (view == "cellar") planner.cellar.reset_form();
				if (view == "collections") planner.load_collections();
			}
			
			// Set mode
			self.mode = view;
		}
		
		function back(full_close){
			// back to crop info
			if (self.crop){
				self.crop = null;
				if (!full_close) return;
			}
			
			open_view("");
		}
		
		function open_crop(crop){
			self.mode = "cropinfo";
			self.crop = crop;
		}
		
		function export_data(){
			// Save player
			//planner.player.save();
			
			// Export data
			var out_data = {};
			out_data.plans = LOAD_JSON("plans") || [];
			out_data.cellar = planner.cellar.get_data();
			out_data.collections = planner.get_collections_data();
			//out_data.player = LOAD_JSON("player");
			out_data.version = DATA_VERSION;
			
			var blob = new Blob([JSON.stringify(out_data)], {type: "octet/stream"});
			var blob_url = window.URL.createObjectURL(blob);
			
			var link = document.createElement("a");
			link.href = blob_url;
			link.style = "display: none";
			link.download = "Crop Planner [" + Date.now() + "]" + ".json";
			document.body.appendChild(link);
			link.click();
		}
		
		function import_data(){
			var input = $("<input type='file' accept='.json'>").appendTo("body");
			input.css("display", "none");
			input.change(read_file);
			input.click();
		}
		
		function read_file(evt){
			var file = evt.target.files[0];
			if (!file) return;
			
			// Read data from JSON file
			var reader = new FileReader;
			reader.onload = function(e){
				var data = {};
				
				try {
					data = JSON.parse(e.target.result);
				} catch(e){
					alert("Not valid JSON data to import.")
					return;
				}
				
				//if (!data.plans || !data.player){
				if (!data.plans && !data.cellar && !data.collections){
					alert("Invalid data to import.")
					return;
				}
				
				if (data.version != DATA_VERSION){
					alert("Incompatible plan version.");
					return;
				}
				
				if (data.plans) SAVE_JSON("plans", data.plans);
				//SAVE_JSON("player", data.player);
				
				// Exports made before the cellar existed have no cellar data
				if (data.cellar){
					planner.cellar.set_data(data.cellar);
					planner.cellar.save();
				}
				if (data.collections){
					planner.set_collections_data(data.collections);
					SAVE_JSON("collections", planner.get_collections_data());
				}
				
				var plan_count = load_data();
				//planner.player.load();
				update(planner.years[0].data.farm, true); // Update farm
				update(planner.years[0].data.greenhouse, true); // Update greenhouse
				update(planner.years[0].data.ginger_island, true); // Update ginger island
				$scope.$apply();
				alert("Successfully imported " + plan_count + " plans into " + planner.years.length + " year(s).");
				console.log("Imported " + plan_count + " plans into " + planner.years.length + " year(s).");
			};
			
			reader.readAsText(file);
		}
		
		// Import the crops currently growing in a Stardew Valley save file
		function import_save_file(){
			var input = $("<input type='file'>").appendTo("body");
			input.css("display", "none");
			input.change(function(evt){
				var file = evt.target.files[0];
				input.remove();
				if (!file) return;
				
				var reader = new FileReader;
				reader.onload = function(e){
					try {
						self.save_import.result = planner.import_save_file(e.target.result, self.save_import.clear);
						self.save_import.error = "";
					} catch (error){
						self.save_import.result = null;
						self.save_import.error = error.message || "Could not read the save file.";
					}
					$scope.$apply();
				};
				reader.readAsText(file);
			});
			input.click();
		}
		
		function legacy_import_data(){
			if (!confirm("This will attempt to import planner data from the old v1 planner, and will overwrite any current plans. This change is not reversible and is not guaranteed to always work. Continue?")) return;
			
			// Load old v1 planner data
			var plan_data = localStorage.getItem("crops");
			if (!plan_data){ alert("No plan data to import"); return; }
			plan_data = JSON.parse(plan_data);
			if (!plan_data){ alert("No plan data to import"); return; }
			
			// Create new plan data
			var new_plans = [{"farm":{}, "greenhouse":{}, "ginger_island":{}}];
			$.each(plan_data, function(date, plans){
				date = parseInt(date);
				$.each(plans, function(i, plan){
					plan.date = date;
					if (!planner.crops[plan.crop]) return; // Invalid crop
					
					if (plan.greenhouse){
						if (!new_plans[0].greenhouse[date]) new_plans[0].greenhouse[date] = [];
						delete plan.greenhouse;
						new_plans[0].greenhouse[date].push(plan);
					} else if (plan.ginger_island){
						if(!new_plans[0].ginger_island[date]) new_plans[0].ginger_island[date] = [];
						delete plan.ginger_island;
						new_plans[0].ginger_island[date].push(plan);
					}else {
						if (!new_plans[0].farm[date]) new_plans[0].farm[date] = [];
						new_plans[0].farm[date].push(plan);
					}
					
					plan_count++;
				});
			});
			
			// Save data
			SAVE_JSON("plans", new_plans);
			
			// Reload data and update
			var plan_count = load_data();
			update(planner.years[0].data.farm, true); // Update farm
			update(planner.years[0].data.greenhouse, true); // Update greenhouse
			update(planner.years[0].data.ginger_island, true); // Update ginger island
			alert("Successfully imported " + plan_count + " legacy plans into " + planner.years.length + " year(s).");
			console.log("Imported " + plan_count + " legacy plans into " + planner.years.length + " year(s).");
		}
	}
	
	
	/****************
		Cellar class - batches of artisan goods aging in casks [single instance]
	****************/
	function Cellar(){
		var self = this;
		self.products = [];			// Goods a cask accepts (config.cellar.products)
		self.casks = 33;			// Casks owned
		self.batches = [];			// Batches sorted by the day they are ready
		self.peak = 0;				// Most casks in use at the same time
		self.error = "";
		self.newbatch = {};
		self.qualities = [
			{id: 0, name: "Normal"},
			{id: 1, name: "Silver"},
			{id: 2, name: "Gold"}
		];
		
		self.add = add;
		self.remove = remove;
		self.ready_on = ready_on;
		self.reset_form = reset_form;
		self.format = format;
		self.save = save;
		self.load = load;
		self.get_data = get_data;
		self.set_data = set_data;
		
		var product_map = {};
		var ready = {};				// {absolute day: [batch, ...]}
		var default_casks = 33;
		var quality_names = ["Normal", "Silver", "Gold", "Iridium"];
		
		
		init();
		
		
		function init(){
			var config = planner.config.cellar || {};
			if (config.casks > 0) default_casks = config.casks;
			self.casks = default_casks;
			
			$.each(config.products || [], function(i, product){
				product = {
					id: product.id,
					name: product.name,
					days: product.days,		// Days from normal quality to silver/gold/iridium
					image: "images/cellar/" + product.id + ".png"
				};
				self.products.push(product);
				product_map[product.id] = product;
			});
			
			load();
			reset_form();
		}
		
		// Batch object from saved/entered data; returns nothing if the data is invalid
		function create_batch(data){
			if (!data) return;
			var product = product_map[data.product];
			var amount = parseInt(data.amount);
			var quality = parseInt(data.quality) || 0;
			var date = parseInt(data.date);
			if (!product || !(amount > 0) || !(date > 0) || quality < 0 || quality > 2) return;
			
			// Aging continues from the starting quality
			var done = quality ? product.days[quality - 1] : 0;
			var milestones = [];
			for (var q = quality + 1; q <= 3; q++){
				milestones.push({quality: q, name: quality_names[q], date: date + product.days[q - 1] - done});
			}
			
			return {
				product: product,
				amount: amount,
				quality: quality,
				quality_name: quality_names[quality],
				date: date,							// Absolute day the casks were filled
				milestones: milestones,
				ready: milestones[milestones.length - 1].date	// Absolute day of iridium quality
			};
		}
		
		// Rebuild everything that is derived from the list of batches
		function refresh(){
			self.batches.sort(function(a, b){ return (a.ready - b.ready) || (a.date - b.date); });
			
			ready = {};
			var changes = [];
			$.each(self.batches, function(i, batch){
				if (!ready[batch.ready]) ready[batch.ready] = [];
				ready[batch.ready].push(batch);
				changes.push({date: batch.date, amount: batch.amount});
				changes.push({date: batch.ready, amount: -batch.amount});
			});
			
			// Casks emptied on a day can be refilled on the same day
			changes.sort(function(a, b){ return (a.date - b.date) || (a.amount - b.amount); });
			var used = 0;
			self.peak = 0;
			$.each(changes, function(i, change){
				used += change.amount;
				if (used > self.peak) self.peak = used;
			});
		}
		
		// Add the batch entered in the sidebar form
		function add(){
			var form = self.newbatch;
			var amount = String(form.amount === undefined || form.amount === null ? "" : form.amount).replace(/\s/g, "");
			var year = parseInt(form.year);
			var day = parseInt(form.day);
			
			self.error = "";
			if (!amount.match(/^[0-9]+$/) || parseInt(amount) <= 0) self.error = "Enter the number of casks.";
			else if (!(year >= 1)) self.error = "Enter the year.";
			else if (!(day >= 1 && day <= SEASON_DAYS)) self.error = "The day must be between 1 and " + SEASON_DAYS + ".";
			else if (!planner.seasons[form.season]) self.error = "Choose a season.";
			if (self.error) return false;
			
			var batch = create_batch({
				product: form.product,
				amount: amount,
				quality: form.quality,
				date: ((year - 1) * YEAR_DAYS) + (form.season * SEASON_DAYS) + day
			});
			if (!batch){
				self.error = "Choose a product.";
				return false;
			}
			
			self.batches.push(batch);
			refresh();
			save();
			return true;
		}
		
		// Remove a batch (e.g. once the casks have been emptied)
		function remove(batch){
			var index = self.batches.indexOf(batch);
			if (index == -1) return;
			self.batches.splice(index, 1);
			refresh();
			save();
		}
		
		// Batches reaching iridium quality on a day of the year currently shown
		function ready_on(date){
			if (!planner.cyear) return;
			return ready[planner.cyear.start + date - 1];
		}
		
		// Point the form at the year and season currently shown
		function reset_form(){
			self.error = "";
			self.newbatch = {
				product: self.newbatch.product || (self.products[0] && self.products[0].id),
				amount: 1,
				quality: 0,
				year: planner.cyear ? planner.cyear.index + 1 : 1,
				season: planner.cseason ? planner.cseason.index : 0,
				day: self.newbatch.day || 1
			};
		}
		
		// Readable absolute day, e.g. "Fall 5, Year 2"
		function format(date){
			if (!date) return "";
			var year = Math.floor((date - 1) / YEAR_DAYS);
			var year_day = ((date - 1) % YEAR_DAYS) + 1;
			var season = planner.seasons[Math.floor((year_day - 1) / SEASON_DAYS)];
			return season.name + " " + (((year_day - 1) % SEASON_DAYS) + 1) + ", Year " + (year + 1);
		}
		
		// Data for saving/exporting
		function get_data(){
			var data = {casks: self.casks > 0 ? Math.floor(self.casks) : default_casks, batches: []};
			$.each(self.batches, function(i, batch){
				data.batches.push({product: batch.product.id, amount: batch.amount, quality: batch.quality, date: batch.date});
			});
			return data;
		}
		
		// Replace the cellar with saved/imported data; invalid batches are skipped
		function set_data(data){
			data = data || {};
			self.casks = parseInt(data.casks) > 0 ? parseInt(data.casks) : default_casks;
			self.batches = [];
			$.each($.isArray(data.batches) ? data.batches : [], function(i, batch_data){
				var batch = create_batch(batch_data);
				if (batch) self.batches.push(batch);
			});
			refresh();
		}
		
		function save(){
			SAVE_JSON("cellar", get_data());
		}
		
		function load(){
			var data;
			try { data = LOAD_JSON("cellar"); } catch (e){ data = null; }
			set_data(data);
		}
	}
	
	
	/****************
		Player class - user-set player configs [single instance]
	****************/
	function Player(){
		var self = this;
		self.level = 0; // farming level; starts at 0
		self.tiller = false;
		self.agriculturist = false;
		
		self.load = load
		self.save = save;
		self.toggle_perk = toggle_perk;
		self.quality_chance = quality_chance;
		
		// Miscellaneous client settings
		self.settings = {
			show_events: true,
		};
		
		
		init();
		
		
		function init(){
			load();
			console.log("Loaded player settings");
		}
		
		// Load player config from browser storage
		function load(){
			var pdata = LOAD_JSON("player");
			if (!pdata) return;
			
			if (pdata.tiller) self.tiller = true;
			if (pdata.agriculturist) self.agriculturist = true;
			if (pdata.level) self.level = pdata.level;
			if (pdata.settings) self.settings = pdata.settings;
		}
		
		// Save player config to browser storage
		function save(){
			var pdata = {};
			if (self.tiller) pdata.tiller = self.tiller;
			if (self.agriculturist) pdata.agriculturist = self.agriculturist;
			pdata.settings = self.settings;
			pdata.level = self.level;
			SAVE_JSON("player", pdata);
		}
		
		// Toggle profession perks
		function toggle_perk(key){
			self[key] = !self[key];
			
			// Must have Tiller to have Agriculturist
			if (!self.tiller && key == "tiller"){
				self.agriculturist = false;
			} else if (self.agriculturist && key == "agriculturist"){
				self.tiller = true;
			}
		}
		
		// Get scalar value of chance of crop being 0=regular; 1=silver; 2=gold quality
		// [SOURCE: StardewValley/Crop.cs : function harvest]
		function quality_chance(quality, mult, locale){
			quality = quality || 0;		// Default: check regular quality chance
			mult = mult || 0;			// Multiplier given by type of fertilizer used (0, 1, or 2)
			
			var gold_chance = 0.2 * (self.level / 10) + 0.2 * mult * ((self.level + 2) / 12) + 0.01;
			var silver_chance = Math.min(0.75, gold_chance * 2) * (1 - gold_chance);
			
			var chance = 0;
			switch (quality){
				case 0:
					chance =  1 - (gold_chance + silver_chance);
					break;
				case 1:
					chance = Math.min(1, silver_chance);
					break;
				case 2:
					chance = Math.min(1, gold_chance);
					break;
			}
			
			if (locale) return Math.round(chance * 100);
			return chance;
		}
	}
	
	
	/****************
		Season class - representing one of the four seasons
	****************/
	function Season(ind){
		var self = this;
		self.index = ind;
		self.id;
		self.name;
		self.start = 0;
		self.end = 0;
		
		
		init();
		
		
		function init(){
			var seasons = ["spring", "summer", "fall", "winter"];
			self.id = seasons[self.index];
			self.name = self.id.charAt(0).toUpperCase() + self.id.slice(1);
			self.start = (self.index * SEASON_DAYS) + 1;
			self.end = self.start + SEASON_DAYS - 1;
		}
	}
	
	Season.prototype.get_image = function(){
		return "images/seasons/" + this.id + ".png";
	};
	
	
	/****************
		Crop class - represents a crop
	****************/
	function Crop(data){
		var self = this;
		
		// Config properties
		self.id;
		self.name;
		self.sell;
		self.buy;
		self.seasons = [];
		self.stages = [];
		self.regrow;
		self.wild = false;
		self.index;				// In-game item id of the seed
		self.type = "";			// fruit / vegetable / flower
		self.prices = {};		// Sell prices of the crop and its artisan goods
		self.products = {};		// Names of the artisan goods
		self.indoors_only = false;	// Only grows in greenhouse / on Ginger Island
		self.harvest_days;			// Fixed days of the year the crop can be harvested on
		
		// Harvest data
		self.harvest = {
			min: 1,
			max: 1,
			level_increase: 1,
			extra_chance: 0
		};
		
		// Custom properties
		self.note = "";
		self.start = 0;			// Start of grow season(s)
		self.end = 0;			// End of grow season(s)
		self.grow = 0;			// Total days to grow
		self.profit = 0;		// Minimum profit/day (for crops info menu)
		self.fixed_profit = 0;	// Fixed budget profit
		
		
		init();
		
		
		function init(){
			if (!data) return;
			
			// Base properties
			self.id = data.id;
			self.name = data.name;
			self.sell = data.sell;
			self.buy = data.buy;
			self.seasons = data.seasons;
			self.stages = data.stages;
			self.regrow = data.regrow;
			if (data.wild) self.wild = true;
			self.index = data.index;
			if (data.indoors_only) self.indoors_only = true;
			if (data.harvest.days) self.harvest_days = data.harvest.days;
			
			// Harvest data
			if (data.harvest.min) self.harvest.min = data.harvest.min;
			if (data.harvest.max) self.harvest.max = data.harvest.max;
			if (data.harvest.level_increase) self.harvest.level_increase = data.harvest.level_increase;
			if (data.harvest.extra_chance) self.harvest.extra_chance = data.harvest.extra_chance;
			
			// Custom properties
			if (data.note) self.note = data.note;
			self.start = get_season(data.seasons[0]).start;
			self.end = get_season(data.seasons[data.seasons.length-1]).end;
			self.grow = 0;
			for (var i = 0; i < data.stages.length; i++){
				self.grow += data.stages[i];
			}
			
			// Sell prices of the crop and the artisan goods made from it
			// Preserves Jar: 2 x base price + 50 (fruit: Jelly, vegetable: Pickles)
			// Keg: fruit -> Wine (3 x base price), vegetable -> Juice (2.25 x base price)
			// Cask: aged to iridium quality = 2 x base price of the Wine/Beer/Pale Ale
			if (data.type) self.type = data.type;
			self.prices = {
				regular: self.get_sell(0),
				silver: self.get_sell(1),
				gold: self.get_sell(2),
				preserves: null,
				keg: null,
				aged: null
			};
			
			if (self.type == "fruit" || self.type == "vegetable"){
				var is_fruit = self.type == "fruit";
				self.prices.preserves = (2 * self.sell) + 50;
				self.products.preserves = is_fruit ? "Jelly" : "Pickles";
				self.prices.keg = Math.floor(self.sell * (is_fruit ? 3 : 2.25));
				self.products.keg = is_fruit ? "Wine" : "Juice";
				if (is_fruit) self.prices.aged = self.prices.keg * 2;
			}
			
			// Crops with their own keg product (Beer, Pale Ale, Green Tea, Coffee)
			if (data.keg){
				self.prices.keg = data.keg.sell;
				self.products.keg = data.keg.name;
				if (data.keg.amount > 1) self.products.keg += " (" + data.keg.amount + " per item)";
				self.prices.aged = data.keg.cask ? data.keg.sell * 2 : null;
			}
			
			// Calculate profit per day
			var season_days = (self.end - self.start) + 1;
			var regrowths = self.regrow ? Math.floor(((season_days - 1) - self.grow) / self.regrow) : 0;
			if (self.harvest_days){
				// Harvests after the first one when planted on the first day
				regrowths = -1;
				for (var i = 0; i < self.harvest_days.length; i++){
					if (self.harvest_days[i] >= self.start + self.grow) regrowths++;
				}
				regrowths = Math.max(0, regrowths);
			}
			
			var plantings = 1;
			if (!regrowths) plantings = Math.floor((season_days - 1) / self.grow);
			var growth_days = (plantings * self.grow) + (regrowths * (self.regrow ? self.regrow : 0));
			
			self.profit -= self.buy * plantings;
			self.profit += self.harvest.min * self.get_sell() * (plantings + regrowths);
			self.profit = round(self.profit / growth_days, 1);
			
			// Calculate fixed budget profit
			var budget = 1000; // 1000g worth of seeds
			var plantings = self.buy ? Math.floor(budget / self.buy) : 1; // free seeds: one planting
			var growth_days = self.grow + (regrowths * (self.regrow ? self.regrow : 0));
			
			self.fixed_profit -= self.buy * plantings;
			self.fixed_profit += self.harvest.min * self.get_sell() * (plantings + regrowths);
			self.fixed_profit = round((self.fixed_profit / growth_days), 1);
		}
	}
	
	// Get crop quality-modified sell price
	// [SOURCE: StardewValley/Object.cs : function sellToStorePrice]
	Crop.prototype.get_sell = function(quality){
		quality = quality || 0;
		return Math.floor(this.sell * (1 + (quality * 0.25)));
	};
	
	// Check if crop can grow on date/season
	Crop.prototype.can_grow = function(date, is_season, in_greenhouse){
		var self = this;
		
		// Expected numeric date, received array of seasons
		if (date.constructor === Array){
			var result = false;
			$.each(date, function(i, v){
				result = result || self.can_grow(v, is_season, in_greenhouse);
				if (result) return false; // break on true
			});
			return result;
		}
		
		if (in_greenhouse && (date <= YEAR_DAYS)) return true;
		if (this.indoors_only) return false;
		if (is_season){
			var season = date;
			if (typeof season == "string") season = planner.get_season(season);
			return (this.start <= season.start) && (this.end >= season.end);
		} else {
			return (date >= this.start) && (date <= this.end);
		}
	};
	
	// Check if crop can be harvested on a day of the year
	// (only restricts crops with fixed harvest days, e.g. Tea Leaves)
	Crop.prototype.is_harvest_day = function(date, indoors){
		if (!this.harvest_days) return true;
		for (var i = 0; i < this.harvest_days.length; i++){
			var day = this.harvest_days[i];
			if (day == date) return true;
			// Indoors the same days of every season count (incl. winter)
			if (indoors && ((day - 1) % SEASON_DAYS) == ((date - 1) % SEASON_DAYS)) return true;
		}
		return false;
	};
	
	// Get url to Stardew Valley wiki
	Crop.prototype.get_url = function(){
		var fragment = this.id.split("_");
		for (var i=0; i<fragment.length; i++){
			fragment[i] = fragment[i].charAt(0).toUpperCase() + fragment[i].slice(1);
		}
		fragment = fragment.join("_");
		return "http://stardewvalleywiki.com/Crops#"+fragment;
	};
	
	// Get thumbnail image
	Crop.prototype.get_image = function(seeds){
		if (seeds && this.wild){
			return "images/seeds/wild_"+this.seasons[0]+".png";
		}
		if (seeds) return "images/seeds/"+this.id+".png";
		return "images/crops/"+this.id+".png";
	};
	
	
	/****************
		Year class - yearly plans
	****************/
	function Year(year_index){
		var self = this;
		self.index = 0;
		self.start = 0;
		self.end = 0;
		self.data = {};
		
		
		init();
		
		
		function init(){
			self.index = year_index;
			self.start = (self.index * YEAR_DAYS) + 1;
			self.end = self.start + YEAR_DAYS - 1;
			
			self.data.farm = new Farm(self);
			self.data.greenhouse = new Farm(self, true);
			self.data.ginger_island = new Farm(self, false, true);
		}
	}
	
	// Return current Farm object based on planner mode
	Year.prototype.farm = function(){
		return this.data[planner.cmode];
	};
	
	// Returns next year
	Year.prototype.next = function(force_create){
		var next_id = this.index + 1;
		if (next_id >= planner.years.length){
			if (!force_create) return;
			var new_year = new Year(next_id);
			planner.years.push(new_year);
			return new_year;
		}
		return planner.years[next_id];
	};
	
	// Returns previous year
	Year.prototype.previous = function(){
		var next_id = this.index - 1;
		if (next_id < 0) return;
		return planner.years[next_id];
	};
	
	// Get data from year (for saving)
	Year.prototype.get_data = function(){
		var self = this;
		var year_plans = {};
		var total_count = 0;
		
		$.each(self.data, function(type, farm){
			var type_plans = {};
			var type_count = 0;
			
			$.each(farm.plans, function(date, plans){
				if (!plans.length) return;
				type_count += plans.length;
				total_count += plans.length;
				type_plans[date] = [];
				
				$.each(plans, function(i, plan){
					type_plans[date].push(plan.get_data());
				});
			});
			
			if (type_count) year_plans[type] = type_plans;
		});
		
		if (!total_count) return;
		return year_plans;
	};
	
	// Load data into year (from loading)
	Year.prototype.set_data = function(l_data){
		var self = this;
		var plan_count = 0;
		
		$.each(l_data, function(type, plan_data){
			$.each(plan_data, function(date, plans){
				date = parseInt(date);
				
				$.each(plans, function(i, plan){
					plan.date = date;
					if (!planner.crops[plan.crop]) return; // Invalid crop
					var plan_object = new Plan(plan, type == "greenhouse");
					self.data[type].plans[date].push(plan_object);
					plan_count++;
				});
			});
		});
		
		return plan_count;
	};
	
	// Add plan to this farm/year
	Year.prototype.add_plan = function(newplan, date, auto_replant){
		// Validate data
		if (!newplan.crop_id) return false;
		
		// Date out of bounds
		if (date < 1 || date > YEAR_DAYS) return false;
		
		// Check that crop can grow
		var crop = planner.crops[newplan.crop_id];
		if (!crop || !crop.can_grow(date, false, planner.in_greenhouse())) return false;
		newplan.crop = crop;
		
		// Amount to plant
		newplan.amount = parseInt(newplan.amount || 0);
		if (newplan.amount <= 0) return false;
		
		// Add plan
		var plan = new Plan(newplan.get_data(), planner.in_greenhouse());
		plan.date = date;
		this.farm().plans[date].push(plan);
		
		// Auto-replanting within current year
		var crop_growth = plan.get_grow_time();
		var next_planting = date + crop_growth;
		var next_grow = next_planting + crop_growth;
		if (!auto_replant || crop.regrow || (auto_replant && !crop.can_grow(next_grow, false, planner.in_greenhouse()))){
			// Update
			update(this);
			save_data();
		} else if (auto_replant){
			// Auto-replant
			this.add_plan(newplan, next_planting, true);
		}
	};
	
	// Remove plan from current farm/year
	Year.prototype.remove_plan = function(date, index){
		var farm = this.farm();
		if (!farm.plans[date][index]) return;
		var full_update = farm.plans[date][index].crop.regrow;
		farm.plans[date].splice(index, 1);
		save_data();
		update(this, full_update);
	};
	
	
	/****************
		Farm class - used only within Year
	****************/
	function Farm(parent_year, is_greenhouse, is_ginger_island){
		var self = this;
		self.year;
		self.greenhouse = false;
		self.ginger_island = false;
		self.plans = {};
		self.harvests = {};
		self.totals = {};
		
		
		init();
		
		
		function init(){
			self.year = parent_year;
			self.greenhouse = is_greenhouse;
			self.ginger_island = is_ginger_island;
			
			for (var i = 0; i < YEAR_DAYS; i++){
				self.plans[i+1] = [];
			}
			self.totals.season = [new Finance, new Finance, new Finance, new Finance];
		}
	}
	
	// Check if farm has crops that regrow; season param optional
	Farm.prototype.has_regrowing_crops = function(season){
		var start_day = 1;
		var end_day = YEAR_DAYS;
		
		if (season){
			start_day = season.start;
			end_day = season.end;
		}
		
		for (var date = start_day; date <= end_day; date++){
			for (var i = 0; i < this.plans[date].length; i++){
				if (this.plans[date][i].crop.regrow){
					return true;
				}
			}
		}
		return false;
	};
	
	// Get image representing farm type
	Farm.prototype.get_image = function(){
		var type = "scarecrow";
		if(this.greenhouse) type = "greenhouse";
		if(this.ginger_island) type = "ginger_island";
		return "images/" + type + ".png";
	};
	
	/****************
		Harvest class - represents crops harvested on a date
	****************/
	function Harvest(plan, date, is_regrowth){
		var self = this;
		self.date = 0;
		self.plan = {};
		self.crop = {};
		self.yield = {min: 0, max: 0};
		self.revenue = {min: 0, max: 0};
		self.cost = 0;
		self.profit = {min: 0, max: 0};
		self.is_regrowth = false;
		
		
		init();
		
		
		function init(){
			if (!plan || !date) return;
			var crop = plan.crop;
			self.plan = plan;
			self.crop = crop;
			self.date = date;
			
			// Calculate crop yield (+ extra crop drops)
			// [SOURCE: StardewValley/Crop.cs : function harvest]
			self.yield.min = crop.harvest.min * plan.amount;
			self.yield.max = (Math.min(crop.harvest.min + 1, crop.harvest.max + 1 + (planner.player.level / crop.harvest.level_increase))-1) * plan.amount;
			
			// Harvest revenue and costs
			var q_mult = 0;
			if (plan.fertilizer && !plan.fertilizer.is_none()){
				switch (plan.fertilizer.id){
					case "basic_fertilizer":
						q_mult = 1;
						break;
					case "quality_fertilizer":
						q_mult = 2;
						break;
				}
			}
			
			// Fertilizers expire at the beginning of a new season in the greenhouse
			if (self.plan.greenhouse && (planner.get_season(self.date) != planner.get_season(self.plan.date)))
				q_mult = 0;
			
			// Calculate min/max revenue based on regular/silver/gold chance
			var regular_chance = planner.player.quality_chance(0, q_mult);
			var silver_chance = planner.player.quality_chance(1, q_mult);
			var gold_chance = planner.player.quality_chance(2, q_mult);
			
			var min_revenue = crop.get_sell(0);
			var max_revenue = (min_revenue*regular_chance) + (crop.get_sell(1)*silver_chance) + (crop.get_sell(2)*gold_chance);
			max_revenue = Math.min(crop.get_sell(2), max_revenue);
			
			// Quality from fertilizer only applies to picked harvest
			// and not to extra dropped yields
			self.revenue.min = Math.floor(min_revenue) * self.yield.min;
			self.revenue.max = Math.floor(max_revenue) + (Math.floor(min_revenue) * Math.max(0, self.yield.max - 1));
			self.cost = crop.buy * plan.amount;
			
			// Tiller profession (ID 1)
			// [SOURCE: StardewValley/Object.cs : function sellToStorePrice]
			if (planner.player.tiller){
				self.revenue.min = Math.floor(self.revenue.min * 1.1);
				self.revenue.max = Math.floor(self.revenue.max * 1.1);
			}
			
			// Regrowth
			if (is_regrowth){
				self.is_regrowth = true;
				self.cost = 0;
			}
			
			// Harvest profit
			self.profit.min = self.revenue.min - self.cost;
			self.profit.max = self.revenue.max - self.cost;
		}
	}
	
	Harvest.prototype.get_cost = function(locale){
		if (locale) return this.cost.toLocaleString();
		return this.cost;
	};
	
	Harvest.prototype.get_revenue = function(locale, max){
		var value = max ? this.revenue.max : this.revenue.min;
		if (locale) return value.toLocaleString();
		return value;
	};
	
	Harvest.prototype.get_profit = function(locale, max){
		var value = max ? this.profit.max : this.profit.min;
		if (locale) return value.toLocaleString();
		return value;
	};
	
	
	/****************
		Plan class - represents seeds planted on a date
	****************/
	function Plan(data, in_greenhouse){
		var self = this;
		self.date;
		self.crop_id;
		self.crop = {};
		self.amount = 1;
		self.fertilizer = planner.fertilizer["none"];
		self.harvests = [];
		self.greenhouse = false;
		
		
		init();
		
		
		function init(){
			if (!data) return;
			self.date = data.date;
			self.crop = planner.crops[data.crop];
			self.amount = data.amount;
			if (data.fertilizer && planner.fertilizer[data.fertilizer])
				self.fertilizer = planner.fertilizer[data.fertilizer];
			self.greenhouse = in_greenhouse ? true : false;
		}
	}
	
	// Compile data to be saved as JSON
	Plan.prototype.get_data = function(){
		var data = {};
		data.crop = this.crop.id;
		data.amount = this.amount;
		if (this.fertilizer && !this.fertilizer.is_none()) data.fertilizer = this.fertilizer.id;
		return data;
	};
	
	Plan.prototype.get_grow_time = function(){
		var stages = $.extend([], this.crop.stages);
		
		if (this.fertilizer.growth_rate || planner.player.agriculturist){
			// [SOURCE: StardewValley.TerrainFeatures/HoeDirt.cs : function plant]
			var rate = this.fertilizer.growth_rate || 0;
			
			// Agriculturist profession (ID 5)
			if (planner.player.agriculturist) rate += 0.1;
			
			// Days to remove
			var remove_days = Math.ceil(this.crop.grow * rate);
			
			// For removing more than one day from larger stages of growth
			// when there are still days to remove
			var multi_remove = 0;
			
			// Remove days from stages
			while (remove_days > 0 && multi_remove < 3){
				for (var i = 0; i < stages.length; i++){
					if (i > 0 || stages[i] > 1){
						stages[i] -= 1;
						remove_days--;
					}
					
					if (remove_days <= 0) break;
				}
				
				multi_remove++;
			}
		}
		
		// Add up days of growth
		var days = 0;
		for (var i = 0; i < stages.length; i++){
			days += stages[i];
		}
		
		return days;
	};
	
	Plan.prototype.get_cost = function(locale){
		var amount = this.crop.buy * this.amount;
		if (locale) return amount.toLocaleString();
		return amount;
	};
	
	Plan.prototype.get_revenue = function(locale, max){
		var amount = 0;
		for (var i = 0; i < this.harvests.length; i++){
			amount += max ? this.harvests[i].revenue.max : this.harvests[i].revenue.min;
		}
		if (locale) return amount.toLocaleString();
		return amount;
	};
	
	Plan.prototype.get_profit = function(locale, max){
		var amount = this.get_revenue(max) - this.get_cost();
		if (locale) return amount.toLocaleString();
		return amount;
	};
	
	
	/****************
		Fertilizer class - represents a type of fertilizer
	****************/
	function Fertilizer(data){
		var self = this;
		self.id;
		self.name;
		self.buy = 0;
		self.quality = [0, 0, 0]; // for quality-modifying fertilizers
		self.growth_rate = 0; // for growth-modifying fertilizers
		self.index;			// In-game item id
		
		
		init();
		
		
		function init(){
			if (!data) return;
			self.id = data.id;
			self.name = data.name;
			self.buy = data.buy;
			if (data.quality) self.quality = data.quality;
			if (data.growth_rate) self.growth_rate = data.growth_rate;
			self.index = data.index;
		}
	}
	
	// Check if fertilizer is not being used ("none" type)
	Fertilizer.prototype.is_none = function(){
		return this.id == "none";
	};
	
	// Get fertilizer image
	Fertilizer.prototype.get_image = function(){
		if (!this.is_none()) return "images/fertilizer/" + this.id + ".png";
	};
	
	
	/****************
		Finance class - datatype for storing financial details of a day/season/year
	****************/
	function Finance(){
		var self = this;
		self.cost = 0;
		self.revenue = {min: 0, max: 0};
		self.profit = {min: 0, max: 0};
		
		self.plantings = 0; // planting count
		self.harvests = {min: 0, max: 0}; // harvest count
	}
	
	// Return cost value
	Finance.prototype.get_cost = function(locale){
		if (locale) return this.cost.toLocaleString();
		return this.cost;
	};
	
	// Return revenue value (min or max)
	Finance.prototype.get_revenue = function(locale, max){
		var value = max ? this.revenue.max : this.revenue.min;
		if (locale) return value.toLocaleString();
		return value;
	};
	
	// Return profit value (min or max)
	Finance.prototype.get_profit = function(locale, max){
		var value = max ? this.profit.max : this.profit.min;
		if (locale) return value.toLocaleString();
		return value;
	};
	
	// Return plantings count
	Finance.prototype.get_plantings = function(locale){
		if (locale) return this.plantings.toLocaleString();
		return this.plantings;
	};
	
	// Return harvests count (min or max)
	Finance.prototype.get_harvests = function(locale, max){
		var value = max ? this.harvests.max : this.harvests.min;
		if (locale) return value.toLocaleString();
		return value;
	};
	
	
	/****************
		Calendar Event class - event on the calendar
	****************/
	function CalendarEvent(data){
		var self = this;
		self.day;
		self.season;
		
		self.date;
		self.name = "";
		self.festival = false;
		self.others = [];		// Other events on the same day
		
		
		init();
		
		
		function init(){
			if (!data) return;
			self.day = data.day;
			self.season = planner.seasons[data.season];
			
			self.date = (data.season * SEASON_DAYS) + self.day;
			self.name = data.name;
			self.festival = data.festival;
		}
	}
	
	// Get event image
	CalendarEvent.prototype.get_image = function(){
		if (this.festival) return "images/flag.gif";
		return "images/people/" + this.name.toLowerCase() + ".png";
	};
	
	// Get readable text of event
	CalendarEvent.prototype.get_text = function(){
		var text = this.festival ? this.name : this.name + "'s Birthday";
		for (var i = 0; i < this.others.length; i++) text += " / " + this.others[i].get_text();
		return text;
	};
	
	
	/********************************
		RUN INITIALIZATION
	********************************/
	// Initialization runs last since Function.prototype methods
	// aren't hoisted
	init();
}