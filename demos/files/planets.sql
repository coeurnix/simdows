create table planet(name, diameter, moons);
insert into planet values ('Mercury',4879,0),('Venus',12104,0),('Earth',12756,1),('Mars',6792,2),('Jupiter',142984,95),('Saturn',120536,146),('Uranus',51118,28),('Neptune',49528,16);
.mode column
.headers on
.width 10 10 6
select name, diameter, moons from planet where diameter > 10000 order by diameter desc;
