"use client";

import { useState } from "react";

import {
  ModulePage,
  ModuleHeader,
  MetricCard,
  Panel,
  StatusBadge,
  ActionButton,
  SearchInput,
  DataTable,
  ProgressBar,
  DemoBanner,
  type TableColumn,
} from "@/components/ui/OpossumUI";

import { getModuleDefinition } from "@/lib/config/modules";

const definition = getModuleDefinition("people");

const accent = "#E87979";

type TeamMember = {
  id: string;
  name: string;
  role: string;
  department: string;
  hours: number;
  capacity: number;
  status: "Available" | "Assigned" | "Away";
  skills: string[];
};

const initialMembers: TeamMember[] = [
  {
    id: "1",
    name: "Team Member A",
    role: "Project Engineer",
    department: "Engineering",
    hours: 32,
    capacity: 40,
    status: "Assigned",
    skills: ["CAD", "Engineering", "CNC"],
  },
  {
    id: "2",
    name: "Team Member B",
    role: "Production Specialist",
    department: "Manufacturing",
    hours: 36,
    capacity: 40,
    status: "Assigned",
    skills: ["Woodworking", "Assembly", "Finishing"],
  },
  {
    id: "3",
    name: "Team Member C",
    role: "Marketing Coordinator",
    department: "Marketing",
    hours: 24,
    capacity: 40,
    status: "Available",
    skills: ["Marketing", "Photography", "Sales"],
  },
  {
    id: "4",
    name: "Team Member D",
    role: "Procurement Coordinator",
    department: "Operations",
    hours: 28,
    capacity: 40,
    status: "Assigned",
    skills: ["Purchasing", "Inventory", "Logistics"],
  },
  {
    id: "5",
    name: "Team Member E",
    role: "Fabrication Technician",
    department: "Manufacturing",
    hours: 16,
    capacity: 40,
    status: "Available",
    skills: ["Welding", "CNC", "Assembly"],
  },
];

const training = [
  { name: "Workshop Safety", completed: 4, required: 5 },
  { name: "Equipment Operation", completed: 3, required: 5 },
  { name: "Quality Procedures", completed: 2, required: 5 },
];

const inputClass =
  "w-full rounded-lg border border-[#315574] bg-[#08182B] px-3 py-2.5 text-sm text-[#E8F2FF]";

export default function PeoplePage() {
  const [members, setMembers] = useState(initialMembers);
  const [query, setQuery] = useState("");
  const [department, setDepartment] = useState("All");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [newDepartment, setNewDepartment] = useState("Engineering");

  const totalCapacity = members.reduce(
    (sum, member) => sum + (member.status === "Away" ? 0 : member.capacity),
    0
  );

  const assignedHours = members.reduce(
    (sum, member) => sum + (member.status === "Away" ? 0 : member.hours),
    0
  );

  const utilization = totalCapacity > 0
    ? assignedHours / totalCapacity * 100
    : 0;

  const departments = Array.from(
    new Set(members.map((member) => member.department))
  ).sort();

  const skills = Array.from(
    new Set(members.flatMap((member) => member.skills))
  ).sort();

  const columns: TableColumn<TeamMember>[] = [
    {
      key: "name",
      label: "Team Member",
      render: (member) => (
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-full border border-[#E87979]/40 bg-[#E87979]/10 text-xs font-semibold text-[#E87979]">
            {member.name.split(" ").slice(0, 2).map((part) => part[0]).join("")}
          </div>

          <div>
            <p className="font-semibold">{member.name}</p>
            <p className="mt-1 text-xs text-[#91ACC5]">{member.role}</p>
          </div>
        </div>
      ),
    },
    {
      key: "department",
      label: "Department",
      render: (member) => member.department,
    },
    {
      key: "status",
      label: "Availability",
      render: (member) => (
        <select
          aria-label={`Availability for ${member.name}`}
          className={inputClass}
          value={member.status}
          onChange={(event) => {
            const status = event.target.value as TeamMember["status"];

            setMembers((current) => current.map((row) =>
              row.id === member.id ? { ...row, status } : row
            ));
          }}
        >
          <option>Available</option>
          <option>Assigned</option>
          <option>Away</option>
        </select>
      ),
    },
    {
      key: "hours",
      label: "Allocated Hours",
      render: (member) => (
        <div className="flex items-center gap-2">
          <input
            aria-label={`Allocated hours for ${member.name}`}
            className="w-16 rounded-lg border border-[#315574] bg-[#08182B] px-2 py-2 text-sm"
            type="number"
            min="0"
            max={member.capacity}
            value={member.hours}
            onChange={(event) => {
              const hours = Math.max(
                0,
                Math.min(member.capacity, Number(event.target.value) || 0)
              );

              setMembers((current) => current.map((row) =>
                row.id === member.id ? { ...row, hours } : row
              ));
            }}
          />

          <span className="text-xs text-[#91ACC5]">/ {member.capacity}</span>
        </div>
      ),
    },
    {
      key: "utilization",
      label: "Workload",
      render: (member) => (
        <div className="min-w-28">
          <ProgressBar
            value={member.status === "Away" ? 0 : member.hours / member.capacity * 100}
            color={accent}
          />
        </div>
      ),
    },
  ];

  return (
    <ModulePage>
      <ModuleHeader
        module={definition}
        actions={
          <ActionButton
            variant="primary"
            style={{ backgroundColor: accent, color: "#071525" }}
            onClick={() => setCreating(!creating)}
          >
            + Add Team Member
          </ActionButton>
        }
      />

      <DemoBanner description="Interactive workforce management prototype. Team members, workloads and training records are fictional demonstration data." />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Team Members" value={members.length} color={accent} />

        <MetricCard
          label="Available Personnel"
          value={members.filter((member) => member.status === "Available").length}
          color="#80D5A7"
        />

        <MetricCard
          label="Allocated Hours"
          value={`${assignedHours} / ${totalCapacity}`}
          color="#60A5FA"
        />

        <MetricCard
          label="Workforce Utilization"
          value={`${utilization.toFixed(1)}%`}
          color={accent}
        />
      </div>

      {creating && (
        <Panel title="Add Demonstration Team Member">
          <form
            className="grid items-end gap-3 md:grid-cols-4"
            onSubmit={(event) => {
              event.preventDefault();

              if (!name.trim() || !role.trim()) return;

              setMembers((current) => [
                ...current,
                {
                  id: crypto.randomUUID(),
                  name: name.trim(),
                  role: role.trim(),
                  department: newDepartment,
                  hours: 0,
                  capacity: 40,
                  status: "Available",
                  skills: [],
                },
              ]);

              setName("");
              setRole("");
              setCreating(false);
            }}
          >
            <label className="space-y-2 text-xs text-[#A7C4DC]">
              <span>Name</span>
              <input required className={inputClass} value={name} onChange={(event) => setName(event.target.value)} />
            </label>

            <label className="space-y-2 text-xs text-[#A7C4DC]">
              <span>Role</span>
              <input required className={inputClass} value={role} onChange={(event) => setRole(event.target.value)} />
            </label>

            <label className="space-y-2 text-xs text-[#A7C4DC]">
              <span>Department</span>
              <select className={inputClass} value={newDepartment} onChange={(event) => setNewDepartment(event.target.value)}>
                <option>Engineering</option>
                <option>Manufacturing</option>
                <option>Marketing</option>
                <option>Operations</option>
                <option>Finance</option>
                <option>Administration</option>
              </select>
            </label>

            <ActionButton
              type="submit"
              variant="primary"
              style={{ backgroundColor: accent, color: "#071525" }}
            >
              Create Member
            </ActionButton>
          </form>
        </Panel>
      )}

      <Panel title="Department Overview">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {departments.map((item) => {
            const team = members.filter((member) => member.department === item);

            const capacity = team.reduce(
              (sum, member) => sum + (member.status === "Away" ? 0 : member.capacity),
              0
            );

            const allocated = team.reduce(
              (sum, member) => sum + (member.status === "Away" ? 0 : member.hours),
              0
            );

            return (
              <button
                type="button"
                key={item}
                aria-pressed={department === item}
                onClick={() => setDepartment(department === item ? "All" : item)}
                className={`rounded-xl border bg-[#08182B] p-4 text-left transition ${
                  department === item
                    ? "border-[#E87979]"
                    : "border-[#315574] hover:border-[#E87979]"
                }`}
              >
                <p className="text-sm font-semibold">{item}</p>

                <p className="mt-3 text-3xl font-bold text-[#E87979]">
                  {team.length}
                </p>

                <p className="mt-1 text-xs text-[#91ACC5]">Team members</p>

                <div className="mt-4">
                  <ProgressBar value={capacity > 0 ? allocated / capacity * 100 : 0} color={accent} />
                </div>
              </button>
            );
          })}
        </div>
      </Panel>

      <Panel
        title="Workforce Directory"
        actions={
          <div className="flex flex-wrap gap-3">
            <ActionButton onClick={() => setDepartment("All")}>
              All Departments
            </ActionButton>

            <SearchInput
              placeholder="Search team members..."
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        }
      >
        <DataTable
          columns={columns}
          rows={members.filter((member) =>
            (department === "All" || member.department === department) &&
            `${member.name} ${member.role} ${member.department} ${member.skills.join(" ")}`
              .toLowerCase()
              .includes(query.toLowerCase())
          )}
          rowKey={(member) => member.id}
        />
      </Panel>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Workforce Skills and Competencies">
          <div className="space-y-3">
            {skills.map((skill) => (
              <div
                key={skill}
                className="flex items-center justify-between rounded-lg border border-[#315574] bg-[#08182B] px-4 py-3"
              >
                <span className="text-sm">{skill}</span>

                <StatusBadge tone="info">
                  {members.filter((member) => member.skills.includes(skill)).length} qualified
                </StatusBadge>
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Training and Certifications">
          <div className="space-y-5">
            {training.map((item) => (
              <div key={item.name} className="space-y-3 rounded-xl border border-[#315574] bg-[#08182B] p-4">
                <div className="flex justify-between gap-3">
                  <span className="text-sm font-semibold">{item.name}</span>

                  <StatusBadge tone={item.completed === item.required ? "success" : "warning"}>
                    {item.completed} / {item.required}
                  </StatusBadge>
                </div>

                <ProgressBar
                  value={item.completed / item.required * 100}
                  color={accent}
                />
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </ModulePage>
  );
}