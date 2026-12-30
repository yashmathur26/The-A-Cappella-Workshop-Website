import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Form, FormField, FormItem, FormLabel, FormControl, FormMessage } from "@/components/ui/form";

const editStudentSchema = z.object({
  firstName: z.string().min(1, "First name is required").max(40, "First name must be 40 characters or less"),
  lastName: z.string().min(1, "Last name is required").max(40, "Last name must be 40 characters or less"),
  notes: z.string().max(400, "Notes must be 400 characters or less").optional().or(z.literal(""))
});

interface Student {
  id: string;
  firstName: string;
  lastName: string;
  notes?: string;
  createdAt: string;
}

interface EditStudentModalProps {
  isOpen: boolean;
  onClose: () => void;
  student: Student | null;
}

export function EditStudentModal({ isOpen, onClose, student }: EditStudentModalProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const form = useForm<z.infer<typeof editStudentSchema>>({
    resolver: zodResolver(editStudentSchema),
    defaultValues: {
      firstName: "",
      lastName: "",
      notes: ""
    }
  });

  // Update form when student changes
  useEffect(() => {
    if (student) {
      form.reset({
        firstName: student.firstName,
        lastName: student.lastName,
        notes: student.notes || ""
      });
    }
  }, [student, form]);

  const editStudentMutation = useMutation({
    mutationFn: async (data: z.infer<typeof editStudentSchema>) => {
      if (!student) throw new Error("No student selected");
      const cleanData = {
        firstName: data.firstName,
        lastName: data.lastName,
        notes: data.notes || undefined
      };
      return await apiRequest("PUT", `/api/students/${student.id}`, cleanData);
    },
    onSuccess: () => {
      toast({
        title: "Student Updated",
        description: "Your student has been updated successfully.",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/students"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/students"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/registrations"] });
      form.reset();
      onClose();
    },
    onError: (error: any) => {
      toast({
        title: "Failed to Update Student",
        description: error.message || "An error occurred while updating the student.",
        variant: "destructive",
      });
    },
  });

  const onSubmit = (data: z.infer<typeof editStudentSchema>) => {
    editStudentMutation.mutate(data);
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="bg-white border border-line">
        <DialogHeader>
          <DialogTitle className="text-ink">Edit Student</DialogTitle>
          <DialogDescription className="text-ink/75">
            Update your student's information.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="firstName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-ink">First Name</FormLabel>
                    <FormControl>
                      <Input 
                        {...field} 
                        className="bg-mist border-line text-ink placeholder:text-ink/60"
                        placeholder="Enter first name"
                      />
                    </FormControl>
                    <FormMessage className="text-red-700" />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="lastName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-ink">Last Name</FormLabel>
                    <FormControl>
                      <Input 
                        {...field} 
                        className="bg-mist border-line text-ink placeholder:text-ink/60"
                        placeholder="Enter last name"
                      />
                    </FormControl>
                    <FormMessage className="text-red-700" />
                  </FormItem>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name="notes"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-ink">Notes (Optional)</FormLabel>
                  <FormControl>
                    <Textarea 
                      {...field}
                      className="bg-mist border-line text-ink placeholder:text-ink/60 resize-none"
                      placeholder="Any important notes about your student (allergies, special needs, etc.)"
                      rows={3}
                    />
                  </FormControl>
                  <FormMessage className="text-red-700" />
                </FormItem>
              )}
            />

            <div className="flex justify-end space-x-3 pt-4">
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                className="bg-mist border-line text-ink hover:bg-mist-deep"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={editStudentMutation.isPending}
                className="bg-brand"
              >
                {editStudentMutation.isPending ? "Updating..." : "Update Student"}
              </Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}